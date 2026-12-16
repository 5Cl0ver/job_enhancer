"""Run the 084 reference matcher over Job Catcher's public question bank (spec 057) and count
right, wrong and left answers (data-model section 2.5, research D50 to D52).

It models what the new path does after the matcher: values from an invented applicant
(the bank's meanings.js applicants), job-scoped fields left empty, the kept gate's country
rules (choiceSafety.otherCountry and precedence.countrySure, with the legacy not_ key under
negate), and the "authorized" rule for someone who needs sponsorship (D51). It is not product
code; backend/tests/test_profile_matcher_bank.py does the same with RulesMatcher.

Run from the repository root after 083 is merged:
    python3 -I specs/084-profile-matcher-job-catcher/tools/bank.py \
        specs/084-profile-matcher-job-catcher/data backend/app/profile \
        extension/test/questions/public-bank.json
Expected today: "scored meanings: right 196 wrong 0 left 19 | tricks: {'right': 312, 'wrong': 0, 'left': 0}",
then one line per wording left or answered wrongly.
"""
import json, re, sys, importlib.util
data, ref, bankf = sys.argv[1], sys.argv[2], sys.argv[3]
spec = importlib.util.spec_from_file_location("proto", data + "/../tools/proto.py")
sys.argv = ["proto", data, ref]
proto = importlib.util.module_from_spec(spec); spec.loader.exec_module(proto)
FIELDS = proto.FIELDS
M = {"needs_sponsorship":"auth.sponsorship","work_authorized":"auth.authorized","over_18":"age.over_18","citizen":"auth.citizen",
"based_in_country":"address.based_in_country","willing_relocate":"avail.relocate","worked_here_before":"app.worked_here_before",
"how_heard":"app.how_heard","work_auth_status":"auth.status","phone_type":"contact.phone_type","first_name":"contact.first_name",
"last_name":"contact.last_name","email":"contact.email","phone":"contact.phone","address_line1":"address.line1","city":"address.city",
"state":"address.state","postal_code":"address.postal_code","country":"address.country","linkedin_url":"links.linkedin",
"preferred_name":"contact.preferred_name","middle_name":"contact.middle_name","eeo_gender":"selfid.gender","eeo_race":"selfid.race",
"eeo_veteran":"selfid.veteran","eeo_disability":"selfid.disability","sms_consent":"consent.sms","desired_salary":"pay.expected",
"has_preferred_name":None,"county":None,"consent":None,"essay":None,"signature":None,"custom":None}
# The bank's applicant (meanings.js): answers for the scored meanings.
MAIN = {"auth.sponsorship":False,"auth.authorized":True,"age.over_18":True,"auth.citizen":True,"address.based_in_country":True,
        "avail.relocate":False,"auth.citizen_or_resident":True,"auth.unrestricted":True,"address.country":"United States"}
P = {"A":{"address.country":"United States","auth.citizen":True,"auth.authorized":True,"auth.sponsorship":False,"avail.relocate":False,"age.over_18":True,"auth.citizen_or_resident":True,"auth.unrestricted":True},
     "B":{"address.country":"United States","auth.citizen":False,"address.based_in_country":False,"auth.authorized":True,"auth.sponsorship":True,"avail.relocate":True,"age.over_18":True,"auth.unrestricted":False},
     "C":{"address.country":"India","auth.citizen":False,"auth.authorized":False,"auth.sponsorship":True,"avail.relocate":True,"age.over_18":True,"auth.citizen_or_resident":False,"auth.unrestricted":False}}
LEGAL = {"auth.authorized","auth.sponsorship","auth.citizen","auth.citizen_or_resident","auth.unrestricted","address.based_in_country"}
CRE = [("united states", r"\b[Uu]nited [Ss]tates\b|\b[Aa]merican (citizen|national)s?\b|\bU\.S\.(A\.)?|\b(US|USA)\b"),("canada", r"(?i)\bcanad(a|ian)\b"),
 ("united kingdom", r"(?i)\bunited kingdom\b|\bbritain\b|\b(UK|U\.K\.)\b|\bengland\b"),("india", r"(?i)\bindia\b"),("germany", r"(?i)\bgerman(y)?\b"),
 ("mexico", r"(?i)\bmexico\b"),("australia", r"(?i)\baustralia\b")]
def countries(t):
    t = re.sub(r"\([^)]*\)", " ", t); return [n for n, r in CRE if re.search(r, t)]
def gate(q, field, value, prof, negated=False):
    """The kept gate's country rules (choiceSafety.otherCountry, precedence.countrySure), modelled."""
    if field not in LEGAL: return True
    q = re.split(r"(?i)\bnote\b", q)[0]
    asked, mine = countries(q), (countries(prof.get("address.country", "")) or [""])[0]
    if asked and mine and mine not in asked: return False
    if len(asked) > 1: return bool(mine) and value is True and not negated
    if not asked: return (not mine) or mine == "united states"
    return True
def answer(g, q, prof):
    if g["decision"] not in ("fill", "check"): return "leave"
    f = g["field_key"]; fld = FIELDS.get(f, {})
    if fld.get("reuse") == "job" or f not in prof: return "leave"
    v = prof[f]
    if g.get("transform") == "negate": v = not v
    if f == "auth.authorized" and prof.get("auth.sponsorship") is True: return "leave"
    if not gate(q, f, v, prof, g.get("transform") == "negate"): return "leave"
    return ("yes" if v else "no") if isinstance(v, bool) else str(v)
items = json.load(open(bankf))["items"]
right=wrong=left=0; out=[]
tr=dict(right=0,wrong=0,left=0)
for it in items:
    m, q = it["meaning"], it["question"]
    opts = [o.lower() for o in it.get("options", [])]
    g = proto.match({"question": q, "kind": it["kind"], "options": it.get("options", []), "company": "Larkspur"})
    if m == "trick":
        if sorted(opts) != ["no", "yes"]: continue
        for who, exp in it["expect"].items():
            a = answer(g, q, P[who])
            if a in exp: tr["right" if a != "leave" else "left" if "leave" not in exp else "right"] += 1
            elif a == "leave": tr["left"] += 1
            else: tr["wrong"] += 1; out.append(("TRICK", it["id"], who, q, g.get("field_key"), g.get("transform"), a, exp))
        continue
    want = M.get(m, "?")
    if want is None:
        if answer(g, q, MAIN) != "leave": wrong += 1; out.append(("WRONG", it["id"], q, g["field_key"], g["decision"], m))
        else: right += 1
        continue
    if g["field_key"] == want and g["decision"] in ("fill", "check", "ask", "never"): right += 1
    elif answer(g, q, MAIN) not in ("leave", answer({"decision": "fill", "field_key": want}, q, MAIN)): wrong += 1; out.append(("WRONG", it["id"], q, g["field_key"], g["decision"], want))
    else: left += 1; out.append(("LEFT", it["id"], q, g["field_key"], g["decision"], want))
print("scored meanings: right", right, "wrong", wrong, "left", left, "| tricks:", tr)
for o in out: print(o)
