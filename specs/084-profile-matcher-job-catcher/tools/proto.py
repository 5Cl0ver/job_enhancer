"""Reference prototype of the 084 rules matcher (layers 1 to 8, no AI).

It was written with the spec to prove that data/match_vectors.json agrees
with the algorithm in data-model.md section 2 and research.md (D24 to D29, D50). It is not product code: build
backend/app/profile/matcher.py from the spec, test-first, and use this only
to settle a question about what the spec means.

Run from the repository root after 083 is merged:
    python3 -I specs/084-profile-matcher-job-catcher/tools/proto.py \
        specs/084-profile-matcher-job-catcher/data backend/app/profile
It prints one FAIL line per vector that disagrees, then a count.
"""
import json, re, sys
D = sys.argv[1]
P = sys.argv[2] if len(sys.argv) > 2 else "backend/app/profile"
sys.path.insert(0, P)
from clean import clean_question, legacy_key  # 083's frozen cleaner

L = lambda n: json.load(open(f"{D}/{n}"))
CAT = json.load(open(f"{P}/catalog_v1.json"))
FIELDS = {f["id"]: f for f in CAT["fields"]}
CON = L("concepts_en.json")["concepts"]
PAT = L("patterns_en.json")["rules"]
ATT = L("attributes.json")
OPT = L("option_sets_en.json")
TYPC = L("type_compat.json")
TYP = TYPC["types"]
SEED = L("seed_wordings_en.json")["wordings"]
PIVOTS = {"not", "never", "no", "now", "future", "current", "previous"}

def toks(text):
    return tuple(clean_question(text).split())

CONCEPT = {k: [toks(p) for p in v if toks(p)] for k, v in CON.items()}

def find(seq, sub):
    n = len(sub)
    return [i for i in range(len(seq) - n + 1) if seq[i:i + n] == sub]

def phrases(item):
    if item == "{company}":
        return [COMPANY] if COMPANY else []
    return CONCEPT[item[1:]] if item.startswith("#") else [toks(item)] if toks(item) else []

def present(tokens, item, cover):
    hit = False
    for ph in phrases(item):
        for i in find(tokens, ph):
            hit = True
            cover.update(range(i, i + len(ph)))
    return hit

PJ = L("patterns_en.json")
NEG = {toks(w)[0] for w in PJ["negation"] if len(toks(w)) == 1}  # cleaned, as the question
NEGPH = {toks(w) for w in PJ["negation"] if len(toks(w)) > 1}  # "can t": the whole sequence
STRICT = set(PJ["strict_fields"])
FILLER = PJ["filler"]
SUBJ = {t for w in PJ["subjects"] for t in toks(w)}
ATTEST = {t for w in PJ["attest"] for t in toks(w)}
ATTEST_EXCEPT = set(PJ["attest_except"])
EXACT = {"user_wording", "shared_wording", "catalog_example", "seed_wording"}

COMPANY = ()

def pattern_hits(tokens):
    out = []
    for r in PAT:
        if r.get("max_tokens") and len(tokens) > r["max_tokens"]:
            continue
        cover = set()
        if not all(present(tokens, it, cover) for it in r["all"]):
            continue
        if r.get("any") and not any([present(tokens, it, cover) for it in r["any"]]):
            continue
        if any(present(tokens, it, set()) for it in r.get("none", [])):
            continue
        if any(t in NEG for i, t in enumerate(tokens) if i not in cover):
            continue
        if any(not set(range(i, i + len(ph))) <= cover for ph in NEGPH for i in find(tokens, ph)):
            continue
        if "only" in r or r["field"] in STRICT:
            for it in r.get("only", []) + (FILLER if r["field"] in STRICT else []):
                present(tokens, it, cover)
            if len(cover) < len(tokens):
                continue
        out.append((r["field"], r["score"], "pattern", r.get("transform"), r["id"]))
    return out

# exact tables
CATEX = {}
for f in CAT["fields"]:
    for t in (*f.get("examples", {}).get("en", []), f["label"]):
        CATEX.setdefault(clean_question(t), f["id"])
SEEDEX = {clean_question(w): k for k, ws in SEED.items() for w in ws}
KNOWN = [(set(c.split()), k, 0.88) for c, k in {**CATEX, **SEEDEX}.items() if c]

def canon(tokens):
    return set(tokens)

def pivots(ts):
    return {t for t in ts if t in PIVOTS or t.isdigit()}

def option_sets(options):
    ph = {clean_question(x) for x in OPT["placeholders"]}
    dec = {clean_question(x) for x in OPT["decline"]}
    labels = [clean_question(o) for o in options]
    labels = [l for l in labels if l and l not in ph and l not in dec]
    found = []
    if not labels:
        return found
    for name, s in OPT["sets"].items():
        if len(labels) < s["min"]:
            continue
        if "labels" in s:
            members = {clean_question(x) for x in s["labels"]}
            share = sum(l in members for l in labels) / len(labels)
        else:
            share = sum(l.split()[0] in ("yes", "no") for l in labels) / len(labels)
        if share >= s["share"]:
            found.append(name)
    return found

def attr_hits(attrs, system):
    out = []
    ac = (attrs.get("autocomplete") or "").split()
    for t in ac:
        if t in ATT["autocomplete"]:
            out.append((ATT["autocomplete"][t], 0.95, "attribute", None, "autocomplete:" + t))
    if attrs.get("type") in ATT["input_type"]:
        out.append((ATT["input_type"][attrs["type"]], 0.90, "attribute", None, "type:" + attrs["type"]))
    s = ATT["systems"].get(system or "")
    if s:
        strip = s.get("strip_prefix")
        for kind in ("id", "name", "automation"):
            v = attrs.get(kind)
            if not v:
                continue
            if strip:
                v = re.sub(strip, "", v)
            k = s.get(kind, {}).get(v)
            if k:
                out.append((k, 0.97, "attribute", None, f"{system}:{kind}"))
    return out

def match(q, user=None, shared=None):
    text, kind, options = q.get("question", ""), q.get("kind", "text"), q.get("options", [])
    attrs, system = q.get("attrs", {}), q.get("system")
    global COMPANY
    COMPANY = toks(q.get("company") or "")
    c = clean_question(text)
    user = {clean_question(k): v for k, v in (user or {}).items()}
    shared = {clean_question(k): v for k, v in (shared or {}).items()}
    sets = option_sets(options)
    named = {h[0] for h in pattern_hits(tuple(c.split()))} | {CATEX.get(c), SEEDEX.get(c), user.get(c), shared.get(c)}
    if kind == "checkbox" and ATTEST & set(c.split()) and not named & ATTEST_EXCEPT:
        return {"field_key": "legal.agreement", "decision": "never", "layer": "pattern", "score": 0.97, "sets": sets}

    about_someone_else = bool(SUBJ & set(toks(text)))

    def ok(field, layer=None):
        if field in STRICT and layer not in EXACT and about_someone_else:
            return False
        fld = FIELDS.get(field)
        if fld is None or fld["reuse"] == "never":
            return True
        t = fld["type"]
        if kind not in TYPC.get("fields", {}).get(field, TYP[t]):
            return False
        if any(s in OPT["veto"].get(t, []) or s in OPT.get("veto_fields", {}).get(field, []) for s in sets):
            return False
        return True

    exact = None
    if c and c in user: exact = (user[c], 1.0, "user_wording")
    elif c and c in shared: exact = (shared[c], 0.97, "shared_wording")
    elif c and c in CATEX: exact = (CATEX[c], 0.97, "catalog_example")
    elif c and c in SEEDEX: exact = (SEEDEX[c], 0.96, "seed_wording")
    cands = []
    if exact and ok(exact[0]):
        cands = [(exact[0], exact[1], exact[2], None, "")]
    else:
        tokens = tuple(c.split())
        cands += attr_hits(attrs, system)
        cands += pattern_hits(tokens)
        T = set(tokens)
        if T:
            pool = [(set(k.split()), v, 0.9) for k, v in user.items()] + KNOWN
            for ws, k, w in pool:
                if pivots(ws) != pivots(T):
                    continue
                sim = len(ws & T) / len(ws | T)
                if sim >= 0.6:
                    cands.append((k, round(w * sim, 3), "near", None, ""))
        for s in sets:
            st = OPT["sets"][s]
            if st.get("discover"):
                cands.append((st["field"], st["score"], "options", None, s))
        cands = [x for x in cands if ok(x[0], x[2])]
    def nothing():
        d = "fallback" if c and kind != "file" else "unknown"
        return {"field_key": None, "decision": d, "layer": None, "score": 0.0, "sets": sets}
    if not cands:
        return nothing()
    best = {}
    layers = {}
    for f, sc, layer, tr, why in cands:
        layers.setdefault(f, set()).add(layer)
        if f not in best or sc > best[f][0]:
            best[f] = (sc, layer, tr)
    for f in best:
        sc, layer, tr = best[f]
        if len(layers[f] - {"near"}) >= 2 or (len(layers[f]) >= 2 and layer != "near"):
            sc = min(0.99, sc + 0.03)
        for s in sets:
            if OPT["sets"][s].get("field") == f and layer != "options":
                sc = min(0.99, sc + 0.02)
        best[f] = (round(sc, 3), layer, tr)
    ranked = sorted(best.items(), key=lambda x: -x[1][0])
    f, (sc, layer, tr) = ranked[0]
    fld = FIELDS.get(f, {"reuse": "everywhere", "sensitive": False})
    out = {"field_key": f, "layer": layer, "score": sc, "sets": sets}
    if tr: out["transform"] = tr
    if fld["reuse"] == "never":  # a never field wins at any score
        out["decision"] = "never"; return out
    if sc < 0.75:  # no field below the floor, whatever the runner-up
        return nothing()
    if len(ranked) > 1 and ranked[1][1][0] >= sc - 0.05:
        out["decision"] = "ask"; out["also"] = ranked[1][0]; return out
    strong = layer in ("user_wording", "shared_wording", "catalog_example", "seed_wording", "attribute", "pattern")
    if fld.get("sensitive"):
        if sc < 0.75:
            return nothing()
        out["decision"] = "fill" if (sc >= 0.90 and strong) else "ask"
    elif sc >= 0.90:
        out["decision"] = "fill"
    elif sc >= 0.75:
        out["decision"] = "check"
    else:
        return nothing()
    return out

if __name__ == "__main__":
    V = L("match_vectors.json")
    bad = 0
    for v in V["vectors"]:
        got = match(v, v.get("user_wordings"), v.get("shared_wordings"))
        exp = v["expect"]
        diff = {k: (exp.get(k), got.get(k)) for k in ("field_key", "decision", "layer", "transform") if k in exp and exp.get(k) != got.get(k)}
        if exp.get("transform") is None and got.get("transform"):
            diff["transform"] = (None, got["transform"])
        if diff:
            bad += 1
            print("FAIL", v["id"], repr(v.get("question")), diff, got)
    print(len(V["vectors"]), "vectors,", bad, "fail")
