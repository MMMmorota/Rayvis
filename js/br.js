import { collection, onSnapshot, query, orderBy, addDoc, updateDoc, deleteDoc, doc } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";

let unsubscribeBR = null;

// ★ 重要: HTMLから呼べるように window に登録
window.addBR = addBR;
window.updateBR = updateBR;
window.deleteBR = deleteBR;

// ★ 重要: common.jsから呼ばれる初期化関数
export function initBRSystem() {
    console.log("BR System Initialized");
    const q = query(collection(db, "br_players"), orderBy("createdAt"));
    
    if(unsubscribeBR) unsubscribeBR();
    
    unsubscribeBR = onSnapshot(q, (snap) => {
        const list = document.getElementById("br-list");
        if(!list) return;
        list.innerHTML = "";
        snap.forEach(d => {
            const data = d.data();
            const div = document.createElement("div");
            div.className = `br-row ${data.status === 'FIGHT' ? 'fight' : ''}`;
            div.innerHTML = `
                <span style="width:60px;">${data.team}</span>
                <span style="flex:1; font-weight:bold;">${data.name}</span>
                <button class="btn-sub" onclick="window.updateBR('${d.id}', 'status', '${data.status==='ALIVE'?'FIGHT':'ALIVE'}')">FIGHT</button>
                <button class="btn-sub" onclick="window.updateBR('${d.id}', 'status', 'DEAD')">DEAD</button>
                <button class="btn-danger" onclick="window.deleteBR('${d.id}')">×</button>
            `;
            list.appendChild(div);
        });
    });
}

export function addBR() {
    const team = document.getElementById("br-team").value;
    const name = document.getElementById("br-name").value;
    const ch = document.getElementById("br-ch").value;
    if(!name) return;

    addDoc(collection(db, "br_players"), {
        team: team, name: name, stream: ch,
        status: "ALIVE", 
        createdAt: Date.now()
    });
    document.getElementById("br-name").value = "";
    document.getElementById("br-ch").value = "";
}

export function updateBR(id, field, val) {
    updateDoc(doc(db, "br_players", id), { [field]: val });
}

export function deleteBR(id) {
    if(confirm("削除しますか？")) deleteDoc(doc(db, "br_players", id));
}