import { useState, useEffect, useCallback } from "react";

// ─── In-Memory "DB" (SQLite-like) ────────────────────────────────────────────
class StudyDB {
  constructor() {
    this.subjects = [];
    this.sessions = [];
    this.progress = {};
    this.nextId = 1;
  }
  addSubject(data) {
    const s = { id: this.nextId++, ...data, createdAt: Date.now() };
    this.subjects.push(s);
    this.progress[s.id] = { completed: 0, total: 0 };
    return s;
  }
  updateSubject(id, data) {
    this.subjects = this.subjects.map(s => s.id === id ? { ...s, ...data } : s);
  }
  deleteSubject(id) {
    this.subjects = this.subjects.filter(s => s.id !== id);
    delete this.progress[id];
    this.sessions = this.sessions.filter(s => s.subjectId !== id);
  }
  addSession(session) {
    const s = { id: this.nextId++, ...session };
    this.sessions.push(s);
    if (!this.progress[s.subjectId]) this.progress[s.subjectId] = { completed: 0, total: 0 };
    this.progress[s.subjectId].total++;
    return s;
  }
  completeSession(id) {
    this.sessions = this.sessions.map(s => {
      if (s.id === id && !s.done) {
        this.progress[s.subjectId].completed++;
        return { ...s, done: true };
      }
      return s;
    });
  }
  getProgress(subjectId) {
    const p = this.progress[subjectId] || { completed: 0, total: 0 };
    return p.total === 0 ? 0 : Math.round((p.completed / p.total) * 100);
  }
}

// ─── Smart Planner Engine ─────────────────────────────────────────────────────
const DIFFICULTY_WEIGHTS = { Easy: 1, Medium: 2, Hard: 3 };
const PRIORITY_WEIGHTS   = { Low: 1, Normal: 2, High: 3, Critical: 4 };

function computeScore(subject) {
  const diff   = DIFFICULTY_WEIGHTS[subject.difficulty] || 2;
  const prio   = PRIORITY_WEIGHTS[subject.priority]     || 2;
  const daysLeft = Math.max(1, Math.ceil((subject.examDate - Date.now()) / 86400000));
  const urgency  = 10 / daysLeft;
  return diff * prio * urgency;
}

function generatePlan(db, startDate, daysAhead = 14, dailyHours = 4) {
  const subjects = [...db.subjects];
  if (!subjects.length) return [];

  // Score & rank
  const ranked = subjects
    .map(s => ({ ...s, score: computeScore(s) }))
    .sort((a, b) => b.score - a.score);

  const sessions = [];
  const slotMins = dailyHours * 60;

  for (let d = 0; d < daysAhead; d++) {
    const date = new Date(startDate);
    date.setDate(date.getDate() + d);
    const dayLabel = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

    let remaining = slotMins;
    let idx = 0;
    while (remaining >= 30 && idx < ranked.length) {
      const s = ranked[idx % ranked.length];
      // Allocate time proportional to score
      const totalScore = ranked.reduce((a, x) => a + x.score, 0);
      const share = Math.round((s.score / totalScore) * slotMins);
      const duration = Math.min(share, remaining, 120); // cap at 2h per session
      if (duration >= 30) {
        sessions.push({
          subjectId: s.id,
          subjectName: s.name,
          color: s.color,
          date: dayLabel,
          duration,
          topic: pickTopic(s, sessions),
          dateObj: new Date(date),
        });
        remaining -= duration;
      }
      idx++;
    }
  }
  return sessions;
}

const TOPIC_POOL = {
  Math:     ["Algebra", "Calculus", "Statistics", "Geometry", "Trigonometry"],
  Science:  ["Physics", "Chemistry", "Biology", "Lab Report", "Theory Review"],
  History:  ["Ancient Era", "Modern Era", "World Wars", "Civilizations", "Documents"],
  English:  ["Essay Writing", "Literature", "Grammar", "Comprehension", "Vocabulary"],
  Computer: ["Algorithms", "Data Structures", "OS Concepts", "Networking", "DBMS"],
  default:  ["Concepts Review", "Practice Problems", "Past Papers", "Summary Notes", "Flash Cards"],
};

function pickTopic(subject, existing) {
  const pool = TOPIC_POOL[subject.name] || TOPIC_POOL.default;
  const used = existing.filter(s => s.subjectId === subject.id).map(s => s.topic);
  const avail = pool.filter(t => !used.includes(t));
  return avail.length ? avail[0] : pool[existing.filter(s => s.subjectId === subject.id).length % pool.length];
}

// ─── Color Palette ────────────────────────────────────────────────────────────
const COLORS = [
  "#FF6B6B","#FFD93D","#6BCB77","#4D96FF","#F38FFF",
  "#FF9A3C","#00C9A7","#C77DFF","#FF6FB0","#43E8D8",
];

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [db]         = useState(() => new StudyDB());
  const [tab, setTab]= useState("syllabus");
  const [subjects, setSubjects] = useState([]);
  const [plan, setPlan]         = useState([]);
  const [sessions, setSessions] = useState([]);
  const [settings, setSettings] = useState({ dailyHours: 4, daysAhead: 14 });
  const [colorIdx, setColorIdx] = useState(0);
  const [form, setForm] = useState({
    name: "", difficulty: "Medium", priority: "Normal",
    examDate: "", hoursNeeded: 10,
  });
  const [toast, setToast] = useState(null);
  const [editId, setEditId] = useState(null);

  const showToast = (msg, type = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2800);
  };

  const refresh = useCallback(() => {
    setSubjects([...db.subjects]);
    setSessions([...db.sessions]);
  }, [db]);

  const regenerate = useCallback(() => {
    db.sessions = [];
    const newSessions = generatePlan(db, new Date(), settings.daysAhead, settings.dailyHours);
    newSessions.forEach(s => db.addSession(s));
    setPlan([...db.sessions]);
    setSessions([...db.sessions]);
  }, [db, settings]);

  const handleAdd = () => {
    if (!form.name.trim()) return showToast("Subject name required", "error");
    if (!form.examDate)     return showToast("Exam date required", "error");
    const examDate = new Date(form.examDate).getTime();
    if (examDate < Date.now()) return showToast("Exam date must be in the future", "error");

    if (editId !== null) {
      db.updateSubject(editId, { ...form, examDate, color: subjects.find(s=>s.id===editId)?.color });
      setEditId(null);
      showToast("Subject updated!");
    } else {
      const color = COLORS[colorIdx % COLORS.length];
      db.addSubject({ ...form, examDate, color });
      setColorIdx(c => c + 1);
      showToast("Subject added!");
    }
    setForm({ name: "", difficulty: "Medium", priority: "Normal", examDate: "", hoursNeeded: 10 });
    refresh();
  };

  const handleEdit = (s) => {
    setForm({
      name: s.name, difficulty: s.difficulty, priority: s.priority,
      examDate: new Date(s.examDate).toISOString().split("T")[0],
      hoursNeeded: s.hoursNeeded,
    });
    setEditId(s.id);
    setTab("syllabus");
  };

  const handleDelete = (id) => {
    db.deleteSubject(id);
    refresh();
    showToast("Subject removed", "info");
  };

  const handleComplete = (id) => {
    db.completeSession(id);
    setSessions([...db.sessions]);
    showToast("Session marked complete! 🎉");
  };

  const handleGenerate = () => {
    if (!db.subjects.length) return showToast("Add subjects first", "error");
    regenerate();
    setTab("plan");
    showToast("Study plan generated!");
  };

  // Group plan by date
  const planByDate = plan.reduce((acc, s) => {
    acc[s.date] = acc[s.date] || [];
    acc[s.date].push(s);
    return acc;
  }, {});

  const totalProgress = subjects.length
    ? Math.round(subjects.reduce((a, s) => a + db.getProgress(s.id), 0) / subjects.length)
    : 0;

  return (
    <div style={styles.root}>
      {/* Ambient BG */}
      <div style={styles.bg} />
      <div style={styles.bgBlob1} />
      <div style={styles.bgBlob2} />

      {/* Header */}
      <header style={styles.header}>
        <div style={styles.logo}>
          <span style={styles.logoIcon}>◈</span>
          <span style={styles.logoText}>StudyForge</span>
        </div>
        <nav style={styles.nav}>
          {["syllabus","plan","progress","settings"].map(t => (
            <button key={t} style={{...styles.navBtn, ...(tab===t ? styles.navActive : {})}}
              onClick={() => setTab(t)}>
              {t.charAt(0).toUpperCase()+t.slice(1)}
            </button>
          ))}
        </nav>
        <div style={styles.headerRight}>
          <div style={styles.progressRing}>
            <svg width="44" height="44" viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="18" fill="none" stroke="#ffffff18" strokeWidth="4"/>
              <circle cx="22" cy="22" r="18" fill="none" stroke="#FFD93D" strokeWidth="4"
                strokeDasharray={`${(totalProgress/100)*113} 113`}
                strokeLinecap="round" transform="rotate(-90 22 22)"/>
              <text x="22" y="26" textAnchor="middle" fill="#FFD93D" fontSize="10" fontWeight="700">
                {totalProgress}%
              </text>
            </svg>
          </div>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div style={{...styles.toast,
          background: toast.type==="error" ? "#FF6B6B33" : toast.type==="info" ? "#4D96FF33" : "#6BCB7733",
          borderColor: toast.type==="error" ? "#FF6B6B" : toast.type==="info" ? "#4D96FF" : "#6BCB77",
        }}>
          {toast.msg}
        </div>
      )}

      <main style={styles.main}>

        {/* ── SYLLABUS TAB ── */}
        {tab === "syllabus" && (
          <div style={styles.page}>
            <h2 style={styles.pageTitle}>
              {editId ? "✏️ Edit Subject" : "📚 Add Subjects"}
            </h2>

            {/* Form */}
            <div style={styles.card}>
              <div style={styles.formGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Subject Name</label>
                  <input style={styles.input} placeholder="e.g. Mathematics"
                    value={form.name} onChange={e => setForm({...form, name: e.target.value})}/>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Exam Date</label>
                  <input style={styles.input} type="date"
                    value={form.examDate} onChange={e => setForm({...form, examDate: e.target.value})}/>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Difficulty</label>
                  <select style={styles.input} value={form.difficulty}
                    onChange={e => setForm({...form, difficulty: e.target.value})}>
                    {["Easy","Medium","Hard"].map(d=><option key={d}>{d}</option>)}
                  </select>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Priority</label>
                  <select style={styles.input} value={form.priority}
                    onChange={e => setForm({...form, priority: e.target.value})}>
                    {["Low","Normal","High","Critical"].map(p=><option key={p}>{p}</option>)}
                  </select>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Hours Needed: <strong style={{color:"#FFD93D"}}>{form.hoursNeeded}h</strong></label>
                  <input type="range" min="2" max="60" style={styles.range}
                    value={form.hoursNeeded} onChange={e => setForm({...form, hoursNeeded:+e.target.value})}/>
                </div>
              </div>
              <div style={{display:"flex",gap:12,marginTop:16}}>
                <button style={styles.btnPrimary} onClick={handleAdd}>
                  {editId ? "Update Subject" : "＋ Add Subject"}
                </button>
                {editId && (
                  <button style={styles.btnGhost} onClick={() => {
                    setEditId(null);
                    setForm({name:"",difficulty:"Medium",priority:"Normal",examDate:"",hoursNeeded:10});
                  }}>Cancel</button>
                )}
              </div>
            </div>

            {/* Subject list */}
            {subjects.length > 0 && (
              <>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                  <h3 style={styles.sectionTitle}>Your Syllabus ({subjects.length} subjects)</h3>
                  <button style={styles.btnAccent} onClick={handleGenerate}>
                    ⚡ Generate Plan
                  </button>
                </div>
                <div style={styles.subjectGrid}>
                  {subjects.map(s => {
                    const daysLeft = Math.ceil((s.examDate - Date.now()) / 86400000);
                    const prog     = db.getProgress(s.id);
                    return (
                      <div key={s.id} style={{...styles.subjectCard, borderColor: s.color+"55"}}>
                        <div style={{...styles.subjectDot, background: s.color}}/>
                        <div style={styles.subjectInfo}>
                          <div style={styles.subjectName}>{s.name}</div>
                          <div style={styles.subjectMeta}>
                            <span style={{...styles.badge, background: s.color+"22", color: s.color}}>
                              {s.difficulty}
                            </span>
                            <span style={{...styles.badge, background:"#ffffff11", color:"#ccc"}}>
                              {s.priority}
                            </span>
                            <span style={{...styles.badge,
                              background: daysLeft <= 7 ? "#FF6B6B22" : "#ffffff11",
                              color: daysLeft <= 7 ? "#FF6B6B" : "#aaa"}}>
                              {daysLeft}d left
                            </span>
                          </div>
                          <div style={styles.progressBarWrap}>
                            <div style={{...styles.progressBar, width:`${prog}%`, background: s.color}}/>
                          </div>
                          <div style={{fontSize:11,color:"#888",marginTop:3}}>{prog}% complete · {s.hoursNeeded}h needed</div>
                        </div>
                        <div style={styles.subjectActions}>
                          <button style={styles.iconBtn} onClick={()=>handleEdit(s)} title="Edit">✏️</button>
                          <button style={styles.iconBtn} onClick={()=>handleDelete(s.id)} title="Delete">🗑️</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {subjects.length === 0 && (
              <div style={styles.empty}>
                <div style={styles.emptyIcon}>📖</div>
                <p>Add your first subject to get started</p>
              </div>
            )}
          </div>
        )}

        {/* ── PLAN TAB ── */}
        {tab === "plan" && (
          <div style={styles.page}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:24}}>
              <h2 style={styles.pageTitle}>📅 Study Plan</h2>
              <button style={styles.btnAccent} onClick={handleGenerate}>↺ Regenerate</button>
            </div>

            {Object.keys(planByDate).length === 0 ? (
              <div style={styles.empty}>
                <div style={styles.emptyIcon}>🗓️</div>
                <p>No plan yet — add subjects and click Generate Plan</p>
                <button style={{...styles.btnPrimary,marginTop:16}} onClick={()=>setTab("syllabus")}>
                  Go to Syllabus →
                </button>
              </div>
            ) : (
              <div style={styles.planGrid}>
                {Object.entries(planByDate).map(([date, daySessions]) => (
                  <div key={date} style={styles.dayCard}>
                    <div style={styles.dayHeader}>{date}</div>
                    <div style={styles.dayTotal}>
                      {Math.round(daySessions.reduce((a,s)=>a+s.duration,0)/60*10)/10}h total
                    </div>
                    {daySessions.map(s => {
                      const live = sessions.find(x => x.id === s.id);
                      const done = live?.done;
                      return (
                        <div key={s.id} style={{...styles.sessionCard,
                          borderLeft:`3px solid ${s.color}`,
                          opacity: done ? 0.55 : 1,
                        }}>
                          <div style={styles.sessionTop}>
                            <span style={{...styles.sessionSubject, color: s.color}}>{s.subjectName}</span>
                            <span style={styles.sessionDur}>{s.duration}m</span>
                          </div>
                          <div style={styles.sessionTopic}>{s.topic}</div>
                          <button
                            style={{...styles.checkBtn, ...(done ? styles.checkDone : {})}}
                            onClick={() => !done && handleComplete(s.id)}>
                            {done ? "✓ Done" : "Mark Done"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── PROGRESS TAB ── */}
        {tab === "progress" && (
          <div style={styles.page}>
            <h2 style={styles.pageTitle}>📊 Progress Tracker</h2>

            {subjects.length === 0 ? (
              <div style={styles.empty}>
                <div style={styles.emptyIcon}>📈</div>
                <p>No subjects yet — start by adding your syllabus</p>
              </div>
            ) : (
              <>
                {/* Overall */}
                <div style={{...styles.card, textAlign:"center", marginBottom:24}}>
                  <div style={styles.bigPercent}>{totalProgress}%</div>
                  <div style={{color:"#aaa",fontSize:14}}>Overall Completion</div>
                  <div style={{...styles.progressBarWrap, marginTop:12, height:10, borderRadius:5}}>
                    <div style={{...styles.progressBar, width:`${totalProgress}%`,
                      background:"linear-gradient(90deg,#FFD93D,#FF6B6B)", height:"100%", borderRadius:5}}/>
                  </div>
                </div>

                {/* Per subject */}
                <div style={styles.subjectGrid}>
                  {subjects.map(s => {
                    const prog     = db.getProgress(s.id);
                    const p        = db.progress[s.id] || {completed:0,total:0};
                    const daysLeft = Math.ceil((s.examDate - Date.now()) / 86400000);
                    const score    = computeScore(s).toFixed(2);
                    return (
                      <div key={s.id} style={{...styles.progressCard, borderColor: s.color+"44"}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                          <div>
                            <div style={{...styles.subjectName, marginBottom:4}}>{s.name}</div>
                            <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                              <span style={{...styles.badge,background:s.color+"22",color:s.color}}>{s.difficulty}</span>
                              <span style={{...styles.badge,background:"#ffffff11",color:"#ccc"}}>{s.priority}</span>
                              <span style={{...styles.badge,
                                background:daysLeft<=7?"#FF6B6B22":"#ffffff11",
                                color:daysLeft<=7?"#FF6B6B":"#aaa"}}>
                                {daysLeft}d left
                              </span>
                            </div>
                          </div>
                          {/* Circular progress */}
                          <svg width="56" height="56" viewBox="0 0 56 56">
                            <circle cx="28" cy="28" r="22" fill="none" stroke="#ffffff18" strokeWidth="5"/>
                            <circle cx="28" cy="28" r="22" fill="none" stroke={s.color} strokeWidth="5"
                              strokeDasharray={`${(prog/100)*138} 138`}
                              strokeLinecap="round" transform="rotate(-90 28 28)"/>
                            <text x="28" y="33" textAnchor="middle" fill={s.color} fontSize="12" fontWeight="700">
                              {prog}%
                            </text>
                          </svg>
                        </div>
                        <div style={styles.progressBarWrap}>
                          <div style={{...styles.progressBar, width:`${prog}%`, background: s.color}}/>
                        </div>
                        <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"#888",marginTop:6}}>
                          <span>{p.completed}/{p.total} sessions done</span>
                          <span>Priority Score: {score}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* ── SETTINGS TAB ── */}
        {tab === "settings" && (
          <div style={styles.page}>
            <h2 style={styles.pageTitle}>⚙️ Settings</h2>
            <div style={styles.card}>
              <div style={styles.settingRow}>
                <div>
                  <div style={styles.settingLabel}>Daily Study Hours</div>
                  <div style={styles.settingDesc}>How many hours can you study per day?</div>
                </div>
                <div style={styles.settingControl}>
                  <button style={styles.stepBtn} onClick={()=>setSettings(s=>({...s,dailyHours:Math.max(1,s.dailyHours-0.5)}))}>−</button>
                  <span style={styles.settingVal}>{settings.dailyHours}h</span>
                  <button style={styles.stepBtn} onClick={()=>setSettings(s=>({...s,dailyHours:Math.min(12,s.dailyHours+0.5)}))}>+</button>
                </div>
              </div>
              <div style={styles.settingRow}>
                <div>
                  <div style={styles.settingLabel}>Days Ahead</div>
                  <div style={styles.settingDesc}>How many days to plan ahead?</div>
                </div>
                <div style={styles.settingControl}>
                  <button style={styles.stepBtn} onClick={()=>setSettings(s=>({...s,daysAhead:Math.max(3,s.daysAhead-1)}))}>−</button>
                  <span style={styles.settingVal}>{settings.daysAhead}d</span>
                  <button style={styles.stepBtn} onClick={()=>setSettings(s=>({...s,daysAhead:Math.min(60,s.daysAhead+1)}))}>+</button>
                </div>
              </div>
            </div>

            {/* Algorithm Info */}
            <div style={{...styles.card, marginTop:20}}>
              <h3 style={{...styles.sectionTitle,marginBottom:12}}>🤖 How the Engine Works</h3>
              <p style={styles.algoText}>
                StudyForge uses a <strong style={{color:"#FFD93D"}}>weighted priority scoring algorithm</strong> to build your plan.
              </p>
              <div style={styles.algoFormula}>
                Score = Difficulty × Priority × (10 / DaysUntilExam)
              </div>
              <p style={styles.algoText}>
                Subjects with higher scores receive more daily time. Sessions are distributed proportionally across
                your available daily hours, capped at 2 hours per session to prevent burnout.
                Topics rotate automatically so you don't repeat the same material back-to-back.
              </p>
              <div style={{display:"flex",gap:10,flexWrap:"wrap",marginTop:16}}>
                {[
                  {label:"Difficulty",vals:"Easy×1 · Med×2 · Hard×3"},
                  {label:"Priority",vals:"Low×1 · Normal×2 · High×3 · Critical×4"},
                  {label:"Urgency",vals:"10 ÷ days left"},
                ].map(x => (
                  <div key={x.label} style={styles.algoChip}>
                    <div style={{color:"#FFD93D",fontWeight:700,fontSize:12}}>{x.label}</div>
                    <div style={{color:"#aaa",fontSize:11}}>{x.vals}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = {
  root:{position:"relative",minHeight:"100vh",background:"#0a0b0f",color:"#e8e8e8",
    fontFamily:"'DM Sans', 'Segoe UI', sans-serif",overflow:"hidden"},
  bg:{position:"fixed",inset:0,background:"radial-gradient(ellipse at 20% 10%, #1a1030 0%, #0a0b0f 60%)",zIndex:0},
  bgBlob1:{position:"fixed",width:500,height:500,borderRadius:"50%",top:-150,right:-150,
    background:"radial-gradient(circle, #2a1060 0%, transparent 70%)",zIndex:0,opacity:0.5},
  bgBlob2:{position:"fixed",width:400,height:400,borderRadius:"50%",bottom:-100,left:-100,
    background:"radial-gradient(circle, #0d2a20 0%, transparent 70%)",zIndex:0,opacity:0.5},
  header:{position:"sticky",top:0,zIndex:10,display:"flex",alignItems:"center",gap:20,
    padding:"12px 28px",background:"#0f1018cc",backdropFilter:"blur(20px)",
    borderBottom:"1px solid #ffffff12"},
  logo:{display:"flex",alignItems:"center",gap:10,marginRight:"auto"},
  logoIcon:{fontSize:22,color:"#FFD93D"},
  logoText:{fontSize:18,fontWeight:800,letterSpacing:-0.5,
    background:"linear-gradient(135deg,#FFD93D,#FF6B6B)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"},
  nav:{display:"flex",gap:4},
  navBtn:{background:"none",border:"none",color:"#888",cursor:"pointer",padding:"6px 14px",
    borderRadius:8,fontSize:13,fontWeight:600,transition:"all .2s"},
  navActive:{color:"#FFD93D",background:"#FFD93D18"},
  headerRight:{display:"flex",alignItems:"center"},
  progressRing:{cursor:"default"},
  toast:{position:"fixed",top:72,left:"50%",transform:"translateX(-50%)",zIndex:100,
    padding:"10px 22px",borderRadius:10,border:"1px solid",backdropFilter:"blur(10px)",
    fontSize:13,fontWeight:600,letterSpacing:0.2,whiteSpace:"nowrap"},
  main:{position:"relative",zIndex:1,padding:"28px 24px",maxWidth:1100,margin:"0 auto"},
  page:{},
  pageTitle:{fontSize:22,fontWeight:800,marginBottom:20,letterSpacing:-0.5},
  card:{background:"#13151e",border:"1px solid #ffffff12",borderRadius:16,padding:24,marginBottom:16},
  formGrid:{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(200px,1fr))",gap:16},
  field:{display:"flex",flexDirection:"column",gap:6},
  label:{fontSize:12,color:"#888",fontWeight:600,letterSpacing:0.5,textTransform:"uppercase"},
  input:{background:"#0a0b0f",border:"1px solid #ffffff18",borderRadius:8,padding:"9px 12px",
    color:"#e8e8e8",fontSize:13,outline:"none"},
  range:{accentColor:"#FFD93D",width:"100%",cursor:"pointer"},
  btnPrimary:{background:"linear-gradient(135deg,#FFD93D,#ff9a3c)",border:"none",color:"#000",
    padding:"10px 22px",borderRadius:10,fontWeight:700,fontSize:13,cursor:"pointer"},
  btnAccent:{background:"linear-gradient(135deg,#4D96FF,#C77DFF)",border:"none",color:"#fff",
    padding:"9px 20px",borderRadius:10,fontWeight:700,fontSize:13,cursor:"pointer"},
  btnGhost:{background:"#ffffff10",border:"1px solid #ffffff20",color:"#ccc",
    padding:"10px 20px",borderRadius:10,fontWeight:600,fontSize:13,cursor:"pointer"},
  sectionTitle:{fontSize:15,fontWeight:700,color:"#ccc"},
  subjectGrid:{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(300px,1fr))",gap:12},
  subjectCard:{background:"#13151e",border:"1px solid",borderRadius:14,padding:16,
    display:"flex",gap:12,alignItems:"flex-start"},
  subjectDot:{width:10,height:10,borderRadius:"50%",marginTop:5,flexShrink:0},
  subjectInfo:{flex:1},
  subjectName:{fontSize:15,fontWeight:700,marginBottom:6},
  subjectMeta:{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8},
  badge:{fontSize:11,fontWeight:600,padding:"2px 8px",borderRadius:20},
  progressBarWrap:{background:"#ffffff12",borderRadius:4,height:5,overflow:"hidden"},
  progressBar:{height:"100%",borderRadius:4,transition:"width .6s ease"},
  subjectActions:{display:"flex",flexDirection:"column",gap:4},
  iconBtn:{background:"none",border:"none",cursor:"pointer",fontSize:16,padding:4,
    borderRadius:6,transition:"background .2s"},
  empty:{textAlign:"center",padding:"60px 20px",color:"#555"},
  emptyIcon:{fontSize:48,marginBottom:12},
  planGrid:{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(240px,1fr))",gap:16},
  dayCard:{background:"#13151e",border:"1px solid #ffffff10",borderRadius:14,padding:16},
  dayHeader:{fontSize:13,fontWeight:700,color:"#FFD93D",marginBottom:2},
  dayTotal:{fontSize:11,color:"#666",marginBottom:12},
  sessionCard:{background:"#0a0b0f",borderRadius:10,padding:12,marginBottom:8,borderLeft:"3px solid"},
  sessionTop:{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:3},
  sessionSubject:{fontSize:12,fontWeight:700},
  sessionDur:{fontSize:11,color:"#666",background:"#ffffff0a",padding:"2px 6px",borderRadius:6},
  sessionTopic:{fontSize:11,color:"#888",marginBottom:8},
  checkBtn:{background:"#ffffff10",border:"none",color:"#aaa",padding:"4px 10px",
    borderRadius:6,fontSize:11,cursor:"pointer",fontWeight:600},
  checkDone:{background:"#6BCB7722",color:"#6BCB77",cursor:"default"},
  progressCard:{background:"#13151e",border:"1px solid",borderRadius:14,padding:18},
  bigPercent:{fontSize:56,fontWeight:900,
    background:"linear-gradient(135deg,#FFD93D,#FF6B6B)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"},
  settingRow:{display:"flex",justifyContent:"space-between",alignItems:"center",
    padding:"16px 0",borderBottom:"1px solid #ffffff0a"},
  settingLabel:{fontSize:15,fontWeight:700,marginBottom:3},
  settingDesc:{fontSize:12,color:"#666"},
  settingControl:{display:"flex",alignItems:"center",gap:12},
  stepBtn:{background:"#ffffff15",border:"none",color:"#fff",width:32,height:32,borderRadius:8,
    fontSize:18,cursor:"pointer",fontWeight:700},
  settingVal:{fontSize:18,fontWeight:700,color:"#FFD93D",minWidth:48,textAlign:"center"},
  algoText:{fontSize:13,color:"#aaa",lineHeight:1.7,marginBottom:10},
  algoFormula:{background:"#0a0b0f",border:"1px solid #FFD93D44",borderRadius:10,
    padding:"12px 18px",fontFamily:"monospace",fontSize:13,color:"#FFD93D",
    letterSpacing:0.5,margin:"12px 0"},
  algoChip:{background:"#0a0b0f",border:"1px solid #ffffff12",borderRadius:10,padding:"10px 14px"},
};
  