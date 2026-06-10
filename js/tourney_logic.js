import { collection, doc, query, writeBatch, getDocs, updateDoc, setDoc, deleteDoc, addDoc, where, getDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
const BYE_NAME = "Bye"; // ★これを追加（将来「不戦勝」などに変える時はここだけ変更すればOK）

// ==========================================
// シード(大会)管理
// ==========================================
export async function createSeed(name, opts = {}) {
    // opts でウィザードからの追加設定を受け取れる (未指定はデフォルト値)。
    // 作成した doc の id を返すので、呼び出し側でツリー生成やタブ切替に使える。
    const data = {
        name: name,
        createdAt: Date.now(),
        type: opts.type || "DOUBLE",
        playerCount: opts.playerCount || 8,
        pointsToWin: opts.pointsToWin || 2,
        roundNames: {},
        scheduleList: []
    };
    // 任意項目: 値があるものだけ書き込む (空はフィールド自体作らない)
    if (opts.description && opts.description.trim() !== "") data.description = opts.description;
    if (opts.coverImageUrl && opts.coverImageUrl.trim() !== "") data.coverImageUrl = opts.coverImageUrl;
    if (opts.eventDate && opts.eventDate.trim() !== "") data.eventDate = opts.eventDate;
    if (typeof opts.isPublic === "boolean") data.isPublic = opts.isPublic;

    const ref = await addDoc(collection(db, "seeds"), data);
    return ref.id;
}

export async function deleteSeed(sid) {
    // seed 本体 + 関連 matches + 関連 entries をまとめて削除
    await deleteDoc(doc(db, "seeds", sid));

    const matchSnap = await getDocs(query(collection(db, "matches"), where("seedId", "==", sid)));
    if (!matchSnap.empty) {
        const b = writeBatch(db);
        matchSnap.forEach(d => b.delete(d.ref));
        await b.commit();
    }

    const entrySnap = await getDocs(query(collection(db, "entries"), where("seedId", "==", sid)));
    if (!entrySnap.empty) {
        const b2 = writeBatch(db);
        entrySnap.forEach(d => b2.delete(d.ref));
        await b2.commit();
    }
}

export async function updateSeedNameLogic(sid, newName) {
    await updateDoc(doc(db, "seeds", sid), { name: newName });
}

export async function updateRoundName(sid, k, v) {
    await updateDoc(doc(db, "seeds", sid), { [`roundNames.${k}`]: v });
}

export async function addScheduleTimeSlot(sid, timeStr) {
    await updateDoc(doc(db, "seeds", sid), {
        scheduleList: arrayUnion(timeStr)
    });
}


// ==========================================
// ★新規追加: 外部データをそのまま保存する関数
// ==========================================
export async function saveImportedMatches(sid, matches, tourneyName) {
    // 1. 既存のマッチを全削除
    const snap = await getDocs(query(collection(db, "matches"), where("seedId", "==", sid)));
    const b = writeBatch(db);
    snap.forEach(d => b.delete(d.ref));
    
    // 2. シード情報の更新
    b.update(doc(db, "seeds", sid), { 
        name: "CH: " + (tourneyName || "Imported"),
        type: "DOUBLE", 
        updatedAt: Date.now()
    });

    // 3. マッチデータの保存
    matches.forEach(m => {
        const ref = doc(db, "matches", m.docId);
        b.set(ref, m);
    });

    await b.commit();
}
export async function removeScheduleTimeSlot(sid, timeStr) {
    const b = writeBatch(db);
    const seedRef = doc(db, "seeds", sid);
    b.update(seedRef, { scheduleList: arrayRemove(timeStr) });

    const q = query(collection(db, "matches"), where("seedId", "==", sid), where("scheduledTime", "==", timeStr));
    const snap = await getDocs(q);
    snap.forEach(d => {
        b.update(d.ref, { scheduledTime: null });
    });

    await b.commit();
}

export async function assignMatchTime(matchId, timeStr) {
    await updateDoc(doc(db, "matches", matchId), { scheduledTime: timeStr });
}

// ==========================================
// ツリー生成ロジック
// ==========================================
export async function generateBracketLogic(sid, rawN, pts, mode, orderedPlayers = null, applySeeding = false) {
    const numPlayers = parseInt(rawN) || 2;

    // 既存マッチ削除
    const snap = await getDocs(query(collection(db, "matches"), where("seedId", "==", sid)));
    const b = writeBatch(db);
    snap.forEach(d => b.delete(d.ref));

    // シードサイズ計算 (2の累乗)
    let bracketSize = 1;
    while (bracketSize < numPlayers) {
        bracketSize *= 2;
    }

    // シード情報更新
    b.update(doc(db, "seeds", sid), { type: mode, playerCount: numPlayers, pointsToWin: pts, bracketGenerated: true });

    // プレイヤーリストの準備
    let finalPlayerList = [];

    if (orderedPlayers && orderedPlayers.length > 0) {
        let sortedList = [...orderedPlayers];
        while(sortedList.length < bracketSize) sortedList.push(BYE_NAME);

        // ★追加: applySeedingがtrueなら、強者分散アルゴリズム(シード順序)を適用する
        if (applySeeding) {
            const seedIndices = getStandardSeedingOrder(bracketSize);
            finalPlayerList = seedIndices.map(i => sortedList[i]);
        } else {
            finalPlayerList = sortedList;
        }
    } else {
        // ★通常作成時: 空文字で埋める (従来通り)
        for(let i=0; i<numPlayers; i++) finalPlayerList.push("");
    }

    // ペアリング作成
    let pairings = [];
    let pIdx = 0;

    if (orderedPlayers) {
        // リストは既に対戦順に並んでいるので、そのままペアにする
        for (let i = 0; i < bracketSize / 2; i++) {
            const p1 = finalPlayerList[pIdx] || BYE_NAME;
            const p2 = finalPlayerList[pIdx+1] || BYE_NAME;
            pairings.push({ p1, p2 });
            pIdx += 2;
        }
    } else {
        // ★通常時: 上から順に詰める (既存ロジック)
        // (修正提案: 通常時もシード順にした方が良いが、影響範囲が大きいので今回は維持)
        const byeCount = bracketSize - numPlayers;
        for (let i = 0; i < byeCount; i++) {
            const p1 = (pIdx < finalPlayerList.length) ? finalPlayerList[pIdx] : BYE_NAME;
            pairings.push({ p1: p1, p2: BYE_NAME });
            pIdx++;
        }
        while (pIdx < finalPlayerList.length) {
            const p1 = finalPlayerList[pIdx];
            const p2 = (pIdx+1 < finalPlayerList.length) ? finalPlayerList[pIdx+1] : BYE_NAME;
            pairings.push({ p1: p1, p2: p2 });
            pIdx += 2;
        }
    }

    // --- Matches 生成 ---
    let matches = [];
    let ctr = 1;
    let currentCount = bracketSize / 2; 
    let round = 1;
    let matchIdx = 0; 

    while (currentCount >= 1) {
        for (let i = 0; i < currentCount; i++) {
            const m = createMatchObj(sid, "WINNERS", round, i, pts, ctr++);
            
            // Round 1 の場合、ペアリング情報を適用
            if (round === 1) {
                const pair = pairings[matchIdx] || { p1: BYE_NAME, p2: BYE_NAME };
                matchIdx++;

                m.p1 = pair.p1;
                m.p2 = pair.p2;

                // ★Bye自動勝利判定 (勝者をセット)
                if (m.p2 === BYE_NAME && m.p1 !== BYE_NAME) {
                    m.winner = m.p1; m.p1Score = pts; m.info = "Bye Round";
                } else if (m.p1 === BYE_NAME && m.p2 !== BYE_NAME) {
                    m.winner = m.p2; m.p2Score = pts; m.info = "Bye Round";
                } else if (m.p1 === BYE_NAME && m.p2 === BYE_NAME) {
                    m.winner = BYE_NAME; m.info = "Bye Round";
                }
            }
            matches.push(m);
        }
        currentCount /= 2;
        round++;
    }
    const winnersRounds = round - 1;

    // Grand Final
    matches.push(createMatchObj(sid, "FINAL", 999, 0, pts, ctr++));

    // Losers
    if (mode === "DOUBLE") {
        let losersCount = bracketSize / 4; 
        const totalLRounds = (winnersRounds - 1) * 2;
        for (let r = 1; r <= totalLRounds; r++) {
            for (let i = 0; i < losersCount; i++) {
                matches.push(createMatchObj(sid, "LOSERS", r, i, pts, ctr++));
            }
            if (r % 2 === 0) losersCount /= 2;
        }
    }

    // ID割り当て & リンク構築
    matches.forEach(m => {
        if (m.bracketType === "FINAL") m.docId = `${sid}_gf`;
        else m.docId = `${sid}_${m.bracketType.charAt(0).toLowerCase()}_${m.round}_${m.index}`;
    });

    matches.forEach(m => {
        if (m.bracketType === "WINNERS") {
            if (m.round < winnersRounds) {
                m.nextMatchId = `${sid}_w_${m.round + 1}_${Math.floor(m.index / 2)}`;
                m.nextSlot = (m.index % 2 === 0) ? "p1" : "p2";
            } else {
                m.nextMatchId = `${sid}_gf`;
                m.nextSlot = "p1";
            }
            if (mode === "DOUBLE") {
                if (m.round === 1) {
                    m.loserNextMatchId = `${sid}_l_1_${Math.floor(m.index / 2)}`;
                    m.loserNextSlot = (m.index % 2 === 0) ? "p1" : "p2";
                } else {
                    const targetLRound = (m.round - 1) * 2;
                    m.loserNextMatchId = `${sid}_l_${targetLRound}_${m.index}`;
                    m.loserNextSlot = "p1"; 
                }
            }
        }
        if (m.bracketType === "LOSERS") {
            const totalLRounds = (winnersRounds - 1) * 2;
            if (m.round < totalLRounds) {
                if (m.round % 2 !== 0) {
                     m.nextMatchId = `${sid}_l_${m.round + 1}_${m.index}`;
                     m.nextSlot = "p2";
                } else {
                     m.nextMatchId = `${sid}_l_${m.round + 1}_${Math.floor(m.index / 2)}`;
                     m.nextSlot = (m.index % 2 === 0) ? "p1" : "p2";
                }
            } else {
                m.nextMatchId = `${sid}_gf`;
                m.nextSlot = "p2";
            }
        }
    });

    // ★重要: Round 1 でBye勝利が決まっている場合、その勝者を次の試合(Round 2)へ送る処理
    matches.forEach(sourceMatch => {
        if (sourceMatch.winner && sourceMatch.winner !== BYE_NAME && sourceMatch.nextMatchId) {
            const targetMatch = matches.find(m => m.docId === sourceMatch.nextMatchId);
            if (targetMatch) {
                if (sourceMatch.nextSlot === "p1") targetMatch.p1 = sourceMatch.winner;
                else targetMatch.p2 = sourceMatch.winner;
            }
        }
    });

    // 保存 (下書きデータ d_ もセット)
    matches.forEach(m => {
        if (m.p1 !== undefined) m.d_p1 = m.p1;
        if (m.p2 !== undefined) m.d_p2 = m.p2;
        if (m.winner !== null) { 
            m.d_winner = m.winner;
            m.d_p1Score = m.p1Score;
            m.d_p2Score = m.p2Score;
            m.d_info = m.info;
        }
        b.set(doc(db, "matches", m.docId), m);
    });
    
    await b.commit();
}

// ▼▼▼ ★新規追加: シードシャッフル実行ロジック ▼▼▼
export async function shuffleSeedingLogic(sid) {
    // 1. WINNERS Round 1 の試合を取得
    const q = query(collection(db, "matches"), 
        where("seedId", "==", sid), 
        where("bracketType", "==", "WINNERS"), 
        where("round", "==", 1)
    );
    const snap = await getDocs(q);
    let r1Matches = [];
    snap.forEach(d => r1Matches.push({ ...d.data(), docId: d.id }));
    
    if (r1Matches.length === 0) return alert("シャッフル対象の試合(Round 1)が見つかりません");

    // index順にソート
    r1Matches.sort((a, b) => a.index - b.index);

    // 2. 現在の名前リストを抽出
    let currentList = [];
    r1Matches.forEach(m => {
        // 下書きがあればそちらを優先
        const p1 = (m.d_p1 !== undefined) ? m.d_p1 : m.p1;
        const p2 = (m.d_p2 !== undefined) ? m.d_p2 : m.p2;
        currentList.push(p1);
        currentList.push(p2);
    });

    // 3. シャッフル順序を計算
    const size = currentList.length;
    const seedIndices = getStandardSeedingOrder(size);
    const newList = seedIndices.map(i => currentList[i]);

    // 4. データ更新 (★重要: 下書き d_ だけを更新し、本番 p1 は触らない)
    const b = writeBatch(db);
    let listIdx = 0;
    const pts = r1Matches[0].pointsToWin || 2;

    r1Matches.forEach(m => {
        const newP1 = newList[listIdx++];
        const newP2 = newList[listIdx++];
        
        let updateData = {
            d_p1: newP1, d_p2: newP2, // 下書きのみ更新
            d_winner: null,           // 下書き勝者リセット
            d_p1Score: 0, d_p2Score: 0,
            d_info: ""
        };

        // Bye判定 & 下書き上での勝利セット
        if (newP2 === BYE_NAME && newP1 !== BYE_NAME) {
            updateData.d_winner = newP1;
            updateData.d_p1Score = pts;
            updateData.d_info = "Bye Round";
        } else if (newP1 === BYE_NAME && newP2 !== BYE_NAME) {
            updateData.d_winner = newP2;
            updateData.d_p2Score = pts;
            updateData.d_info = "Bye Round";
        } else if (newP1 === BYE_NAME && newP2 === BYE_NAME) {
            updateData.d_winner = BYE_NAME;
            updateData.d_info = "Bye Round";
        }

        b.update(doc(db, "matches", m.docId), updateData);
    });

    await b.commit();
    // ★ここでの自動進行呼び出しは削除 (tourney.js側で一括公開するため)
}
// ★シード順序計算関数 (ファイルの末尾に追加)
function getStandardSeedingOrder(size) {
    if (size < 2) return [0];
    let rounds = [0, 1];
    while (rounds.length < size) {
        let temp = [];
        for(let i=0; i<rounds.length; i++) {
            temp.push(rounds[i]);
            temp.push((rounds.length * 2 - 1) - rounds[i]);
        }
        rounds = temp;
    }
    return rounds;
}
function createMatchObj(sid, type, r, i, pts, ctr) {
    return {
        seedId: sid, bracketType: type, round: r, index: i,
        p1: "", p2: "", p1Score: 0, p2Score: 0, pointsToWin: pts, stream: "", winner: null,
        nextMatchId: "null", nextSlot: "null", 
        loserNextMatchId: "null", loserNextSlot: "null",
        scheduledTime: null,
        createdAt: Date.now() + ctr
    };
}

export function updMLogic(id, f, v) { 
    updateDoc(doc(db, "matches", id), { [`d_${f}`]: v }); 
}

export async function addScoreLogic(id, k, cur, tgt, name) {
    const ns = parseInt(cur) + 1;
    const fieldScore = `d_${k==="p1"?"p1Score":"p2Score"}`;
    
    // 更新データを準備
    const updateData = { [fieldScore]: ns };
    
    // ★修正: スコアが勝利条件に達したら、同時に「勝者」も書き込む
    // これにより、1回の操作でスコアと勝敗が同時に確定します
    if (ns >= tgt) {
        updateData.d_winner = name;
    }
    
    // 1回の updateDoc で実行
    await updateDoc(doc(db, "matches", id), updateData);
}
// ★修正: ここでは「下書き(d_winner)」を更新するだけにする (遷移はしない)
export async function setWinLogic(id, winnerName) {
    const matchRef = doc(db, "matches", id);
    await updateDoc(matchRef, { d_winner: winnerName });
}

// ★修正: 公開(Publish)のタイミングで、勝者・敗者を次のマッチへ送る
export async function publishMatchLogic(currentMatches, id) {
    const m = currentMatches.find(x => x.docId === id);
    if(!m) return;

    const b = writeBatch(db);
    const matchRef = doc(db, "matches", id);

    // 1. データ更新（下書き d_ を本番に反映）
    const u = {};
    const fields = ['p1', 'p2', 'p1Score', 'p2Score', 'stream', 'winner', 'info'];
    fields.forEach(f => { if (m[`d_${f}`] !== undefined) u[f] = m[`d_${f}`]; });

    // 勝者が決まったら終了時刻を記録、取り消されたら削除
    if(u.winner && !m.endedAt) u.endedAt = Date.now();
    if(u.winner === null || u.winner === "") u.endedAt = null;

    // 反映した内容を再度 d_ にも書き戻す（整合性維持）
    fields.forEach(f => { if (u[f] !== undefined) u[`d_${f}`] = u[f]; });
    b.update(matchRef, u);

    // 2. 遷移ロジック（勝者・敗者の名前を決定）
    const newWinner = (u.winner !== undefined) ? u.winner : m.winner;
    const newP1 = (u.p1 !== undefined) ? u.p1 : m.p1;
    const newP2 = (u.p2 !== undefined) ? u.p2 : m.p2;

    const wName = (newWinner || "").trim();
    const p1Name = (newP1 || "").trim();
    const p2Name = (newP2 || "").trim();

    let loserName = "";
    if (wName !== "") {
        if (wName === p1Name) loserName = p2Name;
        else if (wName === p2Name) loserName = p1Name;
    }

    // WINNERS進行（次の試合へ勝者を送る）
    if (m.nextMatchId && m.nextMatchId !== "null") {
        const nextRef = doc(db, "matches", m.nextMatchId);
        const fieldPub = (m.nextSlot === "p1") ? "p1" : "p2";
        const fieldDraft = (m.nextSlot === "p1") ? "d_p1" : "d_p2";
        b.update(nextRef, { [fieldPub]: wName, [fieldDraft]: wName });
    }

    // LOSERS進行（敗者復活枠へ敗者を送る）
    if (m.loserNextMatchId && m.loserNextMatchId !== "null") {
        const loserRef = doc(db, "matches", m.loserNextMatchId);
        const fieldPub = (m.loserNextSlot === "p1") ? "p1" : "p2";
        const fieldDraft = (m.loserNextSlot === "p1") ? "d_p1" : "d_p2";
        // 敗者がByeならByeを送る（定数使用）
        const val = (wName) ? (loserName === BYE_NAME ? BYE_NAME : loserName) : "";
        
        b.update(loserRef, { [fieldPub]: val, [fieldDraft]: val });
    }

    // =========================================================
    // ★追加: Grand Final リセット判定ロジック
    // =========================================================
    // 条件: Round 999 (GF) で、P2 (Losers勝者) が勝利した場合
    if (m.bracketType === "FINAL" && m.round === 999) {
        if (wName === p2Name && wName !== "") {
            
            // 既にリセット試合があるか確認 (重複作成防止)
            const resetMatchId = `${m.seedId}_gf_reset`;
            
            // ★注意: ここで getDoc を使うため関数は async である必要があります
            const resetRef = doc(db, "matches", resetMatchId);
            const resetCheck = await getDoc(resetRef);
            
            if (!resetCheck.exists()) {
                // リセット試合 (Round 1000) を新規作成
                const resetMatch = {
                    seedId: m.seedId,
                    bracketType: "FINAL",
                    round: 1000, // 1000 = Reset Match
                    index: 0,
                    p1: p1Name, // 選手はそのまま
                    p2: p2Name,
                    d_p1: p1Name,
                    d_p2: p2Name,
                    p1Score: 0,
                    p2Score: 0,
                    d_p1Score: 0,
                    d_p2Score: 0,
                    pointsToWin: m.pointsToWin, // 勝利条件継承
                    stream: m.stream || "",
                    winner: null,
                    d_winner: null,
                    nextMatchId: "null",
                    nextSlot: "null",
                    loserNextMatchId: "null",
                    loserNextSlot: "null",
                    info: "Grand Final Reset", // 分かりやすい表示
                    d_info: "Grand Final Reset",
                    createdAt: Date.now()
                };
                
                // バッチに追加して作成
                b.set(resetRef, resetMatch);
            }
        }
    }
    // =========================================================

    await b.commit();

    // 3. ★連鎖判定（次の試合も不戦勝なら自動で進める）
    if (m.nextMatchId && m.nextMatchId !== "null") {
        await checkAndAutoAdvance(m.nextMatchId);
    }
    if (m.loserNextMatchId && m.loserNextMatchId !== "null") {
        await checkAndAutoAdvance(m.loserNextMatchId);
    }
}

// ★新規追加: 試合をチェックし、不戦勝条件なら勝者を決めて再帰的に進める関数
async function checkAndAutoAdvance(matchId) {
    const d = await getDoc(doc(db, "matches", matchId));
    if (!d.exists()) return;
    
    const m = { docId: d.id, ...d.data() };
    const p1 = m.p1 || "";
    const p2 = m.p2 || "";
    
    let autoWinner = null;

    if (p2 === BYE_NAME && p1 !== BYE_NAME) {
        autoWinner = p1;
    } else if (p1 === BYE_NAME && p2 !== BYE_NAME) {
        autoWinner = p2;
    } else if (p1 === BYE_NAME && p2 === BYE_NAME) {
        autoWinner = BYE_NAME;
    }

    if (autoWinner !== null && m.winner !== autoWinner) {
        const b = writeBatch(db);
        const ref = doc(db, "matches", matchId);
        const updateData = {
            winner: autoWinner,
            d_winner: autoWinner,
            p1Score: (p2 === BYE_NAME ? m.pointsToWin : 0),
            p2Score: (p1 === BYE_NAME ? m.pointsToWin : 0),
            d_p1Score: (p2 === BYE_NAME ? m.pointsToWin : 0),
            d_p2Score: (p1 === BYE_NAME ? m.pointsToWin : 0),
            info: "Bye Round",
            d_info: "Bye Round",
            endedAt: Date.now()
        };
        b.update(ref, updateData);
        await b.commit();

        const updatedMatch = { ...m, ...updateData };
        // 再帰的に次の試合へ進める
        await publishMatchLogic([updatedMatch], matchId);
    }
}

// ==========================================
// スイスドロー・ロジック
// ==========================================

// 1. スイスドロー初期生成 (Round 1)
export async function generateSwissRound1(sid, N, pts) {
    const b = writeBatch(db);
    
    // 既存マッチ削除
    const snap = await getDocs(query(collection(db, "matches"), where("seedId", "==", sid)));
    snap.forEach(d => b.delete(d.ref));
    
    // シード情報更新
    b.update(doc(db, "seeds", sid), { type: "SWISS", playerCount: N, pointsToWin: pts });

    // プレイヤー仮定義 (本来はエントリーリストから取るが、今は番号で生成)
    // ランダムにシャッフルしてペアリング
    let players = [];
    for(let i=1; i<=N; i++) players.push(`Player ${i}`);
    players = players.sort(() => Math.random() - 0.5);

    let matchCtr = 0;
    for (let i = 0; i < players.length; i += 2) {
        // 奇数の場合のBye対応
        let p1 = players[i];
        let p2 = players[i+1] || BYE_NAME;

        // Byeなら自動勝利
        let winner = (p2 === BYE_NAME) ? p1 : null;
        let p1Score = (p2 === BYE_NAME) ? pts : 0;
        let p2Score = 0;

        // Match Obj作成
        const m = {
            seedId: sid, bracketType: "SWISS", round: 1, index: matchCtr,
            p1: p1, p2: p2, p1Score: p1Score, p2Score: p2Score, pointsToWin: pts, stream: "", winner: winner,
            nextMatchId: "null", nextSlot: "null", loserNextMatchId: "null", loserNextSlot: "null",
            scheduledTime: null, createdAt: Date.now() + matchCtr
        };
        const docId = `${sid}_swiss_1_${matchCtr}`;
        m.docId = docId;
        b.set(doc(db, "matches", docId), m);
        matchCtr++;
    }

    await b.commit();
}

// 2. 次のラウンドを生成 (ペアリングアルゴリズム)
export async function generateNextSwissRoundLogic(sid) {
    // 全試合取得
    const snap = await getDocs(query(collection(db, "matches"), where("seedId", "==", sid)));
    let matches = [];
    snap.forEach(d => matches.push(d.data()));

    if(matches.length === 0) return alert("試合データがありません");

    // 現在の最大ラウンド数を特定
    let currentRound = 0;
    matches.forEach(m => { if(m.round > currentRound) currentRound = m.round; });

    // 未完了の試合があるかチェック (Byeは除く)
    const incomplete = matches.filter(m => m.round === currentRound && !m.winner && m.p2 !== BYE_NAME);
    if(incomplete.length > 0) return alert("現在のラウンドに未完了の試合があります。全て終了させてから次へ進んでください。");

    // --- 成績計算 ---
    let stats = {}; // { "PlayerName": { wins: 0, played: Set(), hasBye: false } }
    
    // プレイヤー一覧と戦績を抽出
    matches.forEach(m => {
        // p1の初期化
        if (m.p1 && m.p1 !== BYE_NAME) {
            if (!stats[m.p1]) stats[m.p1] = { name: m.p1, wins: 0, played: new Set(), hasBye: false };
        }
        // p2の初期化
        if (m.p2 && m.p2 !== BYE_NAME) {
            if (!stats[m.p2]) stats[m.p2] = { name: m.p2, wins: 0, played: new Set(), hasBye: false };
        }

        // 勝利数加算
        if(m.winner && stats[m.winner]) {
            stats[m.winner].wins += 1;
        }

        // 対戦履歴 & Bye履歴の記録
        if (m.p1 && m.p2) {
            if (m.p2 === BYE_NAME) {
                if (stats[m.p1]) stats[m.p1].hasBye = true;
            } else if (m.p1 === BYE_NAME) {
                // 通常ありえないが念のため
                if (stats[m.p2]) stats[m.p2].hasBye = true;
            } else {
                // 通常対戦
                if (stats[m.p1]) stats[m.p1].played.add(m.p2);
                if (stats[m.p2]) stats[m.p2].played.add(m.p1);
            }
        }
    });

    // OMW% (Opponent Match Win %) を計算
    // = 対戦した相手の勝率の平均（Bye対戦は除外）
    const totalGames = currentRound; // 各プレイヤーの総試合数（Bye含む）
    Object.values(stats).forEach(player => {
        let oppWinRates = [];
        player.played.forEach(oppName => {
            if (stats[oppName]) {
                const opp = stats[oppName];
                // 相手の試合数（Bye戦を除いた実対戦数）
                const oppGames = opp.played.size + (opp.hasBye ? 1 : 0);
                if (oppGames > 0) {
                    // 勝率は最低33%にフロア（MTG標準）
                    const raw = opp.wins / oppGames;
                    oppWinRates.push(Math.max(raw, 1/3));
                }
            }
        });
        player.omw = oppWinRates.length > 0
            ? oppWinRates.reduce((a, b) => a + b, 0) / oppWinRates.length
            : 0;
    });

    // リスト化して勝ち点順（降順）にソート
    // 1st: wins（多い順）、2nd: OMW%（高い順）
    let ranking = Object.values(stats).sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.omw - a.omw;
    });

    let pairs = [];
    let paired = new Set(); // ペア済みプレイヤー名

    // --- 1. 奇数人の場合のBye処理 (最下位優先) ---
    if (ranking.length % 2 !== 0) {
        let byeCandidateIndex = -1;

        // ランキングの「下」から順に「まだByeを取っていない人」を探す
        for (let i = ranking.length - 1; i >= 0; i--) {
            if (!ranking[i].hasBye) {
                byeCandidateIndex = i;
                break;
            }
        }

        // 全員がBye経験済みの場合(稀)、仕方なく一番下の人にする
        if (byeCandidateIndex === -1) {
            byeCandidateIndex = ranking.length - 1;
        }

        const byePlayer = ranking[byeCandidateIndex];
        
        // Byeとして確定
        pairs.push([byePlayer.name, BYE_NAME]);
        paired.add(byePlayer.name);

        // ペアリング対象リストから除外
        ranking.splice(byeCandidateIndex, 1);
    }

    // --- 2. 残りのメンバーでペアリング (上位からグリーディ法) ---
    for (let i = 0; i < ranking.length; i++) {
        const p1 = ranking[i];
        if (paired.has(p1.name)) continue;

        let foundOpponent = false;
        
        // 自分より下位のプレイヤーを順に探索
        for (let j = i + 1; j < ranking.length; j++) {
            const p2 = ranking[j];
            if (paired.has(p2.name)) continue;

            // まだ戦ってないならペア成立
            if (!p1.played.has(p2.name)) {
                pairs.push([p1.name, p2.name]);
                paired.add(p1.name);
                paired.add(p2.name);
                foundOpponent = true;
                break;
            }
        }

        // 相手が見つからなかった場合 (再マッチング等の複雑なバックトラックは省略し、直近の人と当てる)
        if (!foundOpponent) {
            // 未ペアリングの中で一番上位の人を無理やり当てる
            for (let j = i + 1; j < ranking.length; j++) {
                const p2 = ranking[j];
                if (!paired.has(p2.name)) {
                    pairs.push([p1.name, p2.name]); // 重複対戦になるが進行優先
                    paired.add(p1.name);
                    paired.add(p2.name);
                    foundOpponent = true;
                    break;
                }
            }
        }
    }

    // --- DB保存 ---
    const nextRound = currentRound + 1;
    const b = writeBatch(db);
    
    // ポイント設定を継承
    const pts = (matches[0] && matches[0].pointsToWin) ? matches[0].pointsToWin : 2;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            
    pairs.forEach((pair, idx) => {
        const p1 = pair[0];
        const p2 = pair[1];
        
        // Byeならp1の自動勝利
        let winner = (p2 === BYE_NAME) ? p1 : null;
        let p1Score = (p2 === BYE_NAME) ? pts : 0;

        const m = {
            seedId: sid, bracketType: "SWISS", round: nextRound, index: idx,
            p1: p1, p2: p2, p1Score: p1Score, p2Score: 0, pointsToWin: pts, stream: "", winner: winner,
            nextMatchId: "null", nextSlot: "null", loserNextMatchId: "null", loserNextSlot: "null",
            scheduledTime: null, createdAt: Date.now() + idx
        };
        const docId = `${sid}_swiss_${nextRound}_${idx}`;
        m.docId = docId;
        b.set(doc(db, "matches", docId), m);
    });

    await b.commit();
}

