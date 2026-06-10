// js/history.js
import { doc, updateDoc, writeBatch } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";

const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 50; 

export function record(type, targetId, oldData, newData) {
    undoStack.push({ type, targetId, oldData, newData });
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateUiState();
}

// ★Snapshot作成ヘルパー（全フィールドを保存）
export function createSnapshot(matches) {
    return matches.map(m => ({
        docId: m.docId,
        data: {
            // 本番データ
            p1: m.p1 ?? null,
            p2: m.p2 ?? null,
            winner: m.winner ?? null,
            p1Score: m.p1Score ?? 0,
            p2Score: m.p2Score ?? 0,
            info: m.info ?? "",
            stream: m.stream ?? "",
            // 下書きデータ
            d_p1: m.d_p1 ?? m.p1 ?? null,
            d_p2: m.d_p2 ?? m.p2 ?? null,
            d_winner: m.d_winner ?? m.winner ?? null,
            d_p1Score: m.d_p1Score ?? m.p1Score ?? 0,
            d_p2Score: m.d_p2Score ?? m.p2Score ?? 0,
            d_info: m.d_info ?? m.info ?? "",
            d_stream: m.d_stream ?? m.stream ?? "",
            // その他
            endedAt: m.endedAt ?? null
        }
    }));
}

// ★修正: 一括操作を「前後セット」で記録する
export function recordBatch(oldSnap, newSnap) {
    undoStack.push({ type: 'batch_snapshot', oldSnap, newSnap });
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateUiState();
}

export async function undo() {
    if (undoStack.length === 0) return;
    const action = undoStack.pop();
    redoStack.push(action);
    await executeRevert(action, 'undo');
    updateUiState();
}

export async function redo() {
    if (redoStack.length === 0) return;
    const action = redoStack.pop();
    undoStack.push(action);
    await executeRevert(action, 'redo');
    updateUiState();
}

// 実行処理
async function executeRevert(action, mode) {
    console.log(`[History] ${mode} 実行:`, action.type);
    
    if (action.type === 'single') {
        const data = (mode === 'undo') ? action.oldData : action.newData;
        const ref = doc(db, "matches", action.targetId);
        await updateDoc(ref, data);
        console.log(`[History] single更新完了: ${action.targetId}`);
        
    } else if (action.type === 'batch_snapshot') {
        const snap = (mode === 'undo') ? action.oldSnap : action.newSnap;
        if (!snap || snap.length === 0) {
            console.error("[History] スナップショットが空です");
            return;
        }

        console.log(`[History] batch更新開始: ${snap.length}件`);
        
        const b = writeBatch(db);
        snap.forEach(item => {
            if (item.docId && item.data) {
                b.update(doc(db, "matches", item.docId), item.data);
            }
        });
        await b.commit();
        console.log(`[History] batch更新完了`);
    }
}

function updateUiState() {
    const btnUndo = document.getElementById("btn-undo");
    const btnRedo = document.getElementById("btn-redo");
    if(btnUndo) {
        btnUndo.disabled = (undoStack.length === 0);
        btnUndo.style.opacity = (undoStack.length === 0) ? 0.3 : 1;
    }
    if(btnRedo) {
        btnRedo.disabled = (redoStack.length === 0);
        btnRedo.style.opacity = (redoStack.length === 0) ? 0.3 : 1;
    }
}