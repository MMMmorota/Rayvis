import { collection, onSnapshot } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import { applyZoom, changeChannel } from "./viewer.js";

let brData = {};
let activeBRTeam = null;

export function initBRData() {
    onSnapshot(collection(db, "players"), (snap) => {
        brData = {};
        snap.forEach(d => { 
            const p = {id: d.id, ...d.data()}; 
            const t = p.team || "No Team"; 
            if(!brData[t]) brData[t] = []; 
            brData[t].push(p); 
        });
        renderBRTabs();
    });
}

function renderBRTabs() {
    const nav = document.getElementById("sub-nav");
    if(!nav) return;
    
    // Viewer.jsのMode管理下にあるか確認しつつ更新
    // ここでは単純に書き換えます
    nav.innerHTML = "";
    const teams = Object.keys(brData).sort();
    
    teams.forEach(t => {
        const btn = document.createElement("div");
        btn.className = `sub-tab ${t === activeBRTeam ? 'active' : ''}`;
        btn.innerText = t;
        btn.onclick = () => switchBRTeam(t);
        nav.appendChild(btn);
    });
    
    if(!activeBRTeam && teams.length > 0) switchBRTeam(teams[0]);
    else if(activeBRTeam) renderBRList(activeBRTeam);
}

function switchBRTeam(team) {
    activeBRTeam = team;
    document.querySelectorAll(".sub-tab").forEach(el => el.classList.toggle("active", el.innerText === team)); 
    renderBRList(team);
}

function renderBRList(team) {
    const grid = document.getElementById("br-grid");
    if(!grid) return;
    
    grid.innerHTML = "";
    const players = brData[team] || [];
    
    players.forEach(p => {
        const hasStream = p.channel && p.channel.trim() !== "";
        const div = document.createElement("div");
        let statusClass = ""; let icon = "🟢";
        if(p.status === "戦闘中") { statusClass = "fight"; icon = "🔥"; }
        if(p.status === "DEAD") { statusClass = "dead"; icon = "💀"; }
        
        div.className = `br-card ${statusClass} ${hasStream ? 'has-stream' : ''}`;
        div.innerHTML = `
            <div class="status-icon">${icon}</div>
            <div class="br-info">
                <div class="br-name">${p.name}</div>
                <div class="br-meta"><span class="status-badge">${p.status}</span>${hasStream ? '<span>📺 Available</span>' : ''}</div>
            </div>
            ${hasStream ? `<button class="watch-btn">WATCH</button>` : ''}
        `;
        
        if(hasStream) { 
            div.onclick = () => { 
                // ★追加: OBSモード中はクリック無視
                if (document.body.classList.contains('obs-green') || document.body.classList.contains('obs-transparent')) {
                    return;
                }

                document.getElementById("now-playing").innerText = `視聴中: ${p.name}`; 
                changeChannel(p.channel); 
            }; 
        }
        grid.appendChild(div);
    });
    
    applyZoom();
}