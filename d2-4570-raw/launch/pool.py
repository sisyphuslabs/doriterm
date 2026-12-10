
import json,statistics as st,random,sys
D=sys.argv[1]
steps=[("mainStart","main start"),("appReady","app ready"),("windowCreated","window created"),("shown","window shown"),("firstContentfulPaint","first contentful paint"),("hostUp","local host up"),("firstPrompt","first prompt")]
def rows(ns): return [json.loads(l) for n in ns for l in open(D+n+".jsonl") if l.strip()]
ab=rows(["ab-warm2","ab-warm3"]); aa=[rows(["aa-warm2"]),rows(["aa-warm3"])]
def bs(A,B):
    random.seed(1); v=sorted(st.median(random.choices(B,k=len(B)))-st.median(random.choices(A,k=len(A))) for _ in range(4000)); return v[100],v[3899]
p90=lambda v:sorted(v)[int(round(0.9*(len(v)-1)))]
f=lambda v:f"{st.median(v):.1f} [{min(v):.1f}-{max(v):.1f}], {p90(v):.1f}"
print(f"n per side: A={sum(r['versions']['electron']=='45.2.1' for r in ab)} B={sum(r['versions']['electron']!='45.2.1' for r in ab)}; A/A launches={sum(map(len,aa))}")
print("| step | 45.2.1 | 45.7.0 | B-A (CI95) | A/A (CI95) |"); print("|---|---|---|---|---|")
for k,name in steps:
    A=[r["breakdown"][k] for r in ab if r["versions"]["electron"]=="45.2.1"]; B=[r["breakdown"][k] for r in ab if r["versions"]["electron"]!="45.2.1"]
    a1=[x for R in aa for x in [r["breakdown"][k] for r in R][0::2]]; a2=[x for R in aa for x in [r["breakdown"][k] for r in R][1::2]]
    l,h=bs(A,B); l2,h2=bs(a1,a2)
    print(f"| {name} | {f(A)} | {f(B)} | {st.median(B)-st.median(A):+.1f} [{l:+.1f},{h:+.1f}] | {st.median(a2)-st.median(a1):+.1f} [{l2:+.1f},{h2:+.1f}] |")
