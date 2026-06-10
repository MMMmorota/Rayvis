import { doc, updateDoc, writeBatch, collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import * as Logic from "./tourney_logic.js"; 

const BYE_NAME = "Bye";

export async function importFromStartGG(urlOrSlug, apiKey, seedId) {
    alert("現在、構造維持モードの実装はChallongeを優先しています。\nStart.gg対応は次回行います。");
}

export async function importFromChallonge(urlOrId, apiKey, seedId) {
    let tourneyId = urlOrId;
    if (tourneyId.includes("/")) {
        const parts = tourneyId.split("/");
        tourneyId = parts[parts.length - 1];
    }

    // 1. 大会情報
    const tourneyRes = await fetch(`https://api.challonge.com/v1/tournaments/${tourneyId}.json?api_key=${apiKey}`);
    if (!tourneyRes.ok) throw new Error("大会情報の取得に失敗しました");
    const tourneyJson = await tourneyRes.json();
    const tData = tourneyJson.tournament;

    // 2. 参加者情報
    const partsRes = await fetch(`https://api.challonge.com/v1/tournaments/${tourneyId}/participants.json?api_key=${apiKey}`);
    if (!partsRes.ok) throw new Error("参加者リストの取得に失敗しました");
    const partsJson = await partsRes.json();

    const playerMap = {};
    partsJson.forEach(p => {
        const part = p.participant;
        playerMap[part.id] = part.name || part.username || part.display_name || "Unknown";
    });

    // 3. 試合データ
    const matchesRes = await fetch(`https://api.challonge.com/v1/tournaments/${tourneyId}/matches.json?api_key=${apiKey}&state=all`);
    if (!matchesRes.ok) throw new Error("試合データの取得に失敗しました");
    const matchesJson = await matchesRes.json();

    console.log(`[Import] Challonge Matches: ${matchesJson.length}`);

    // 4. データ変換
    // まず全試合をブラケットタイプ・ラウンドでグループ化
    const matchesByRound = {};
    
    matchesJson.forEach(item => {
        const m = item.match;
        let bracketType = "WINNERS";
        let roundNum = m.round;

        if (roundNum < 0) {
            bracketType = "LOSERS";
            roundNum = Math.abs(roundNum);
        }
        
        const key = `${bracketType}_${roundNum}`;
        if (!matchesByRound[key]) matchesByRound[key] = [];
        matchesByRound[key].push(m);
    });
    
    // 各ラウンド内でidentifier順にソート（A, B, C... または AA, AB...）
    Object.keys(matchesByRound).forEach(key => {
        matchesByRound[key].sort((a, b) => {
            // identifierでソート（アルファベット順）
            const idA = a.identifier || "";
            const idB = b.identifier || "";
            return idA.localeCompare(idB);
        });
    });

    const rayvisMatches = [];

    // ソート済みのグループからデータを生成
    Object.keys(matchesByRound).forEach(key => {
        const [bracketType, roundNumStr] = key.split("_");
        const roundNum = parseInt(roundNumStr);
        
        matchesByRound[key].forEach((m, idx) => {
            const p1Name = playerMap[m.player1_id] || ""; 
            const p2Name = playerMap[m.player2_id] || ""; 
            
            let s1 = 0, s2 = 0;
            if (m.scores_csv) {
                const parts = m.scores_csv.split("-");
                if (parts.length >= 2) {
                    s1 = parseInt(parts[0]) || 0;
                    s2 = parseInt(parts[1]) || 0;
                }
            }

            let winnerName = null;
            if (m.winner_id) winnerName = playerMap[m.winner_id];

            const rayvisMatch = {
                seedId: seedId,
                bracketType: bracketType,
                round: roundNum,
                index: idx,  // ソート済みの順序でindex付与
                p1: p1Name, p2: p2Name,
                p1Score: s1, p2Score: s2,
                d_p1Score: s1, d_p2Score: s2,
                d_p1: p1Name, d_p2: p2Name,
                winner: winnerName, d_winner: winnerName,
                pointsToWin: 2, 
                stream: "", info: "",
                createdAt: Date.now() + m.suggested_play_order,
                
                // 判定用一時データ
                _p1id: m.player1_id,
                _p2id: m.player2_id,
                _suggestedOrder: m.suggested_play_order,
                _identifier: m.identifier
            };
            
            rayvisMatch.docId = `${seedId}_${bracketType.toLowerCase()}_${roundNum}_${idx}`;
            rayvisMatches.push(rayvisMatch);
        });
    });

    // ========================================================
    // ★ GF & Reset 判定ロジック (改良版 v2)
    // ========================================================
    
    // 1. "WINNERS" としてマークされている試合だけを抜き出し、ラウンド順・試合順に並べる
    // (ChallongeではGFもResetもWinnersの続きとして扱われるため)
    const potentialFinals = rayvisMatches
        .filter(m => m.bracketType === "WINNERS")
        .sort((a, b) => a._suggestedOrder - b._suggestedOrder);

    // Winnersが存在しない場合はスキップ
    if (potentialFinals.length === 0) {
        console.log("[Import] No Winners matches found, skipping GF detection");
    } else {
        // 2. Winnersの最大ラウンド番号を取得
        const maxWinnersRound = Math.max(...potentialFinals.map(m => m.round));
        
        // 3. 最大ラウンドに属する試合を抽出（GF + Reset候補）
        const finalRoundMatches = potentialFinals
            .filter(m => m.round === maxWinnersRound)
            .sort((a, b) => a._suggestedOrder - b._suggestedOrder);

        console.log(`[Import] Max Winners Round: ${maxWinnersRound}, Matches in final round: ${finalRoundMatches.length}`);

        if (finalRoundMatches.length >= 2) {
            // 最終ラウンドに2試合ある = GF + Reset
            console.log("[Import] Grand Final & Reset detected! (Same round method)");
            
            const gfMatch = finalRoundMatches[0];
            const resetMatch = finalRoundMatches[1];
            
            // GF (Set 1) -> Round 999
            gfMatch.bracketType = "FINAL";
            gfMatch.round = 999;
            gfMatch.index = 0;
            gfMatch.docId = `${seedId}_gf`;

            // Reset (Set 2) -> Round 1000
            resetMatch.bracketType = "FINAL";
            resetMatch.round = 1000;
            resetMatch.index = 0;
            resetMatch.docId = `${seedId}_gf_reset`;
            
        } else if (finalRoundMatches.length === 1) {
            // 最終ラウンドに1試合のみ = GFのみ（Resetなし）
            // ただし、プレイヤーID一致による追加チェック
            const lastMatch = potentialFinals[potentialFinals.length - 1]; 
            const prevMatch = potentialFinals.length >= 2 ? potentialFinals[potentialFinals.length - 2] : null;

            let isResetExists = false;

            // 条件: 最後の2試合のプレイヤーIDが一致する場合（異なるラウンド番号でも）
            if (prevMatch && lastMatch) {
                const hasIds = lastMatch._p1id && lastMatch._p2id && prevMatch._p1id && prevMatch._p2id;
                if (hasIds) {
                    const isSameIds = (
                        (lastMatch._p1id === prevMatch._p1id && lastMatch._p2id === prevMatch._p2id) ||
                        (lastMatch._p1id === prevMatch._p2id && lastMatch._p2id === prevMatch._p1id)
                    );
                    if (isSameIds) {
                        isResetExists = true;
                    }
                }
            }

            if (isResetExists) {
                console.log("[Import] Grand Final & Reset detected! (Player ID match method)");
                
                // prevMatch = Grand Final (Set 1) -> Round 999
                prevMatch.bracketType = "FINAL";
                prevMatch.round = 999;
                prevMatch.index = 0;
                prevMatch.docId = `${seedId}_gf`;

                // lastMatch = Reset (Set 2) -> Round 1000
                lastMatch.bracketType = "FINAL";
                lastMatch.round = 1000;
                lastMatch.index = 0;
                lastMatch.docId = `${seedId}_gf_reset`;
                
            } else {
                // Resetがない場合、最後の1試合だけをGrand Finalとする
                console.log("[Import] Normal Grand Final detected (no Reset).");
                lastMatch.bracketType = "FINAL";
                lastMatch.round = 999;
                lastMatch.index = 0;
                lastMatch.docId = `${seedId}_gf`;
            }
        } else if (potentialFinals.length >= 1) {
            // フォールバック: 何かしらWinnersがあれば最後をGFとする
            const lastMatch = potentialFinals[potentialFinals.length - 1];
            console.log("[Import] Fallback: Setting last Winners match as Grand Final.");
            lastMatch.bracketType = "FINAL";
            lastMatch.round = 999;
            lastMatch.index = 0;
            lastMatch.docId = `${seedId}_gf`;
        }
    }

    // ゴミ掃除
    rayvisMatches.forEach(m => {
        delete m._p1id; delete m._p2id; delete m._suggestedOrder; delete m._identifier;
    });

    // 5. 保存実行
    await Logic.saveImportedMatches(seedId, rayvisMatches, tData.name);

    alert(`インポート完了！\n${rayvisMatches.length}試合の構造を同期しました。`);
}