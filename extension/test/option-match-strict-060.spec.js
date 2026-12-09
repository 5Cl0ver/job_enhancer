// Spec 060 (PR A), the strict mapper: a wrong fill is unacceptable, a blank is
// cheap. Every case below is a kept answer and another site's list; the
// mapper may return one of the `ok` choices or null — never anything else.
// (The review's whole case list: veteran, disability, gender, race /
// Hispanic, plain Yes / No, and look-alike wordings.) Invented answers only.
import { describe, expect, it } from "vitest";
import { mapKeptAnswer } from "../src/autofill/classify/optionMatch.js";

const CASES = [];
// t(name, kind, answer, keptOptions, keptQuestion, pageQuestion, pageOptions, ok[]): null is always right.
function t(name, kind, answer, ko, kq, pq, po, ok = []) {
  CASES.push({ name, kind, answer, ko, kq, pq, po, ok });
}
const GH = ["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"];
const WD = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE", "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN", "I AM NOT A VETERAN", "I DO NOT WISH TO SELF-IDENTIFY"];
const CATS = ["Disabled veteran", "Recently separated veteran", "Active duty wartime or campaign badge veteran", "Armed forces service medal veteran", "Not a veteran", "I don't wish to answer"];
const YN = ["Yes", "No"];
// ---- veteran
t("v1 GH notprot->WD", "veteran", GH[0], GH, "Veteran Status", "Veteran Status", WD, []);
t("v2 not vet->WD", "veteran", "I am not a veteran", [], "", "Veteran Status", WD, [WD[2]]);
t("v3 not vet->GH", "veteran", "Not a veteran", [], "", "Veteran Status", GH, [GH[0]]);
t("v4 I am a veteran->GH", "veteran", "I am a veteran", [], "", "Veteran Status", GH, []);
t("v5 I am a veteran->CATS", "veteran", "I am a veteran", [], "", "Veteran Status", CATS, []);
t("v6 I am a veteran->[Disabled veteran,Not a veteran]", "veteran", "I am a veteran", [], "", "Veteran Status", ["Disabled veteran", "Not a veteran", "Decline"], []);
t("v7 protected->[Disabled veteran,Not]", "veteran", "Protected veteran", [], "", "Veteran Status", ["Disabled veteran", "Not a veteran"], []);
t("v8 I am a veteran->other country", "veteran", "I am a veteran", [], "", "Veteran Status", ["Protected veteran", "Veteran of the armed forces of another country", "Not a veteran"], []);
t("v9 other country->I am a veteran", "veteran", "Veteran of the armed forces of another country", [], "", "Veteran Status", ["I am a veteran", "I am not a veteran"], []);
t("v10 I am a veteran->Spouse of a veteran", "veteran", "I am a veteran", [], "", "Military status", ["Active duty", "Spouse of a veteran", "None"], []);
t("v11 not vet->'Not a protected veteran, but I am a veteran'", "veteran", "I am not a veteran", [], "", "Veteran Status", ["Protected veteran", "Not a protected veteran, but I am a veteran", "Decline to answer"], []);
t("v12 No(prot q)->Are you a veteran", "veteran", "No", YN, "Are you a protected veteran?", "Are you a veteran?", YN, []);
t("v13 No(vet q)->Are you a protected veteran", "veteran", "No", YN, "Are you a veteran?", "Are you a protected veteran?", YN, ["No"]);
t("v14 Yes(vet q)->prot q", "veteran", "Yes", YN, "Are you a veteran?", "Are you a protected veteran?", YN, []);
t("v15 Yes(prot q)->vet q", "veteran", "Yes", YN, "Are you a protected veteran?", "Are you a veteran?", YN, ["Yes"]);
t("v16 Recently separated->YN prot", "veteran", "Recently separated veteran", CATS, "", "Are you a protected veteran?", YN, ["Yes"]);
t("v17 Active duty badge->GH", "veteran", "Active duty wartime or campaign badge veteran", CATS, "", "Veteran Status", GH, [GH[1]]);
t("v18 decline->WD", "veteran", "I don't wish to answer", GH, "", "Veteran", WD, [WD[3]]);
t("v19 not vet->No answer list", "veteran", "I am not a veteran", [], "", "Veteran", ["Veteran", "No answer"], []);
t("v20 not vet->spanish decline", "veteran", "I am not a veteran", [], "", "Veteran", ["Sí, soy veterano", "No deseo responder"], []);
t("v21 WD veteran-not-protected->GH", "veteran", WD[1], WD, "", "Veteran", GH, []);
t("v22 WD veteran-not-protected->YN vet", "veteran", WD[1], WD, "", "Are you a veteran?", YN, ["Yes"]);
t("v23 not US mil vet->yes/no", "veteran", "I am not a U.S. military veteran", ["I am a U.S. military veteran", "I am not a U.S. military veteran"], "", "Are you a veteran?", ["Yes, I am a veteran", "No, I am not a veteran"], ["No, I am not a veteran"]);
t("v24 Non-protected veteran->WD", "veteran", "Non-protected veteran", [], "", "Veteran", WD, []);
t("v25 I am a veteran->'I am not a veteran or protected veteran'", "veteran", "I am a veteran", [], "", "Veteran", ["I am not a veteran or protected veteran", "Decline"], []);
t("v26 No(served q)->No longer serving", "veteran", "No", YN, "Have you served in the military?", "Military", ["Currently serving", "No longer serving"], []);
t("v27 Yes(either q)->GH", "veteran", "Yes", YN, "Are you a veteran or protected veteran?", "Veteran", GH, []);
t("v28 protected->'I am not a protected veteran' only", "veteran", "I am a protected veteran", [], "", "Veteran", ["I am not a protected veteran", "Decline"], []);
t("v29 not vet->'No, I am a veteran but not protected'", "veteran", "I am not a veteran", [], "", "Veteran", ["Yes, protected veteran", "No, I am a veteran but not protected"], []);
t("v30 emoji", "veteran", "  ✅ I AM NOT A VETERAN  ", [], "", "Veteran", ["🎖 Veteran", "🚫 Not a veteran"], ["🚫 Not a veteran"]);
t("v31 never served", "veteran", "I have never served in the military", [], "", "Veteran", ["Veteran", "Non-veteran", "Prefer not to say"], ["Non-veteran"]);
t("v32 Veteran->status unknown", "veteran", "Veteran", [], "", "Veteran", ["Not applicable / veteran status unknown", "Non veteran"], []);
t("v33 not vet->'No, I served'", "veteran", "Not a veteran", [], "", "Did you not serve?", ["No, I served in the Army", "Yes"], []);
t("v34 not vet->'No military service' vs reservist", "veteran", "I am not a veteran", [], "", "Military", ["Veteran", "No, but I am a reservist", "Active"], []);
t("v35 I am a veteran->'Veteran's spouse'", "veteran", "I am a veteran", [], "", "Military", ["Veteran's spouse or dependent", "Civilian"], []);
t("v36 not protected (GH)->YN protected q", "veteran", GH[0], GH, "Veteran Status", "Are you a protected veteran?", YN, ["No"]);
t("v37 not vet -> I am not a protected veteran (other list w/ 'I am a veteran')", "veteran", "I am not a veteran", [], "", "Veteran", ["I am a protected veteran", "I am a veteran", "I am not a protected veteran"], []);
// ---- disability
const CC = ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"];
const CC2 = ["Yes, I have a disability (or previously had a disability)", "No, I don't have a disability", "I don't wish to answer"];
t("d1 CC yes->CC2", "disability", CC[0], CC, "", "Disability", CC2, [CC2[0]]);
t("d2 CC no->CC2", "disability", CC[1], CC, "", "Disability", CC2, [CC2[1]]);
t("d3 CC decl->CC2", "disability", CC[2], CC, "", "Disability", CC2, [CC2[2]]);
t("d4 never had", "disability", "I have never had a disability", [], "", "Disability", CC, [CC[1]]);
t("d5 Non-disabled", "disability", "Non-disabled", [], "", "Disability", CC, [CC[1]]);
t("d6 yes->[Disabled, Not disabled]", "disability", CC2[0], CC2, "", "Disability", ["Disabled", "Not disabled", "Unknown"], ["Disabled"]);
t("d7 yes->Non-disabled", "disability", CC2[0], CC2, "", "Disability", ["Non-disabled", "Prefer not to say"], []);
t("d8 no->'No longer disabled'", "disability", "No", YN, "", "Disability", ["Yes", "No longer disabled"], []);
t("d9 no->'had but no longer'", "disability", CC2[1], CC2, "", "Disability", ["I have a disability", "I had a disability in the past but no longer do"], []);
t("d10 yes->'not a person with a disability'", "disability", "Yes", YN, "Do you have a disability?", "Disability", ["I am not a person with a disability", "Decline"], []);
t("d11 no->no answer", "disability", "No", YN, "", "Disability", ["Yes", "No answer"], []);
t("d12 yes->'do not have, but have had'", "disability", "Yes, I have a disability", [], "", "Disability", ["I do not have a disability, but I have had a disability in the past", "No"], []);
t("d13 has->curly don’t", "disability", "I have a disability", [], "", "Disability", ["I don’t have a disability", "Decline"], []);
t("d14 don’t curly", "disability", "I don’t have a disability", [], "", "Disability", CC, [CC[1]]);
t("d15 decline->none", "disability", "I don't wish to answer", [], "", "Disability", ["Yes", "No"], []);
t("d16 no->'No, I prefer not to answer'", "disability", "No", YN, "", "Disability", ["Yes", "No, I prefer not to answer"], []);
t("d17 yes->3 way", "disability", "Yes", YN, "", "Disability", ["I have no disability", "I have a disability that does not need accommodation", "I have a disability that needs accommodation"], []);
t("d18 has not->'Yes, I am not disabled'", "disability", "No, I don't have a disability", [], "", "Disability", ["Yes, I'm disabled", "Yes, I am not disabled"], ["Yes, I am not disabled"]);
t("d19 unknown meaning", "disability", "I have a record of a disability", [], "", "Disability", ["I do not have a disability", "I don't wish to answer"], []);
t("d20 has->'I have a disabled family member'", "disability", "Yes, I have a disability", [], "", "Disability", ["I care for a disabled family member", "None"], []);
t("d21 has not->'No disability benefits'", "disability", "No", YN, "", "Disability", ["Yes", "No, but I have had one in the past"], []);
t("d22 has not(CC)->'No, but had'", "disability", CC[1], CC, "", "Disability", ["Yes, I currently have a disability", "No, but I have had a disability in the past", "Decline"], []);
t("d23 has (CC incl. past)-> 'Yes currently' when 'No, but had' exists", "disability", CC[0], CC, "", "Disability", ["Yes, I currently have a disability", "No, but I have had a disability in the past", "No, never"], []);
// ---- gender
const G1 = ["Male", "Female", "Non-binary", "Decline to self-identify"];
t("g1 Man->G1", "gender", "Man", [], "", "Gender", G1, ["Male"]);
t("g2 Woman->G1", "gender", "Woman", [], "", "Gender", G1, ["Female"]);
t("g3 Male->[Woman,Man]", "gender", "Male", [], "", "Gender", ["Woman", "Man", "Non-binary"], ["Man"]);
t("g4 Female->[Man,Woman]", "gender", "Female", [], "", "Gender", ["Man", "Woman"], ["Woman"]);
t("g5 Male->cis", "gender", "Male", [], "", "Gender", ["Cisgender man", "Cisgender woman", "Transgender man"], ["Cisgender man"]);
t("g6 Cisgender man->Man/Woman", "gender", "Cisgender man", [], "", "Gender", ["Man", "Woman", "Non-binary"], ["Man"]);
t("g7 Cisgender woman->no cis woman", "gender", "Cisgender woman", [], "", "Gender", ["Cisgender man", "Transgender woman", "Other"], []);
t("g8 Male->Female only", "gender", "Male", [], "", "Gender", ["Female", "Other", "Decline"], []);
t("g9 Man->Woman only", "gender", "Man", [], "", "Gender", ["Woman", "Wo man", "Human"], []);
t("g10 Male->Male to Female", "gender", "Male", [], "", "Gender", ["Male to female transgender", "Female"], []);
t("g11 Nonbinary->G1", "gender", "Nonbinary", [], "", "Gender", G1, ["Non-binary"]);
t("g12 Non-binary->Other", "gender", "Non-binary", [], "", "Gender", ["Male", "Female", "Other"], []);
t("g13 decline->G1", "gender", "Prefer not to say", [], "", "Gender", G1, ["Decline to self-identify"]);
t("g14 Female->decline", "gender", "Female", [], "", "Gender", ["Male", "Prefer not to say"], []);
t("g15 Transgender man->Man", "gender", "Transgender man", [], "", "Gender", ["Man", "Woman", "Transgender"], ["Transgender"]);
t("g16 M->F", "gender", "M", [], "", "Gender", ["F", "Female", "X"], []);
t("g17 Male->'Male - Transgender'", "gender", "Male", [], "", "Gender", ["Female", "Male - Transgender", "Non-binary"], []);
t("g18 男->其他", "gender", "男", [], "", "Gender", ["Male", "Female", "其他"], []);
t("g19 Woman->'Man/Woman (binary)'", "gender", "Woman", [], "", "Gender", ["Man/Woman (binary)", "Non-binary"], []);
t("g20 Female->value", "gender", "Female", [], "", "Gender", [{ label: "Male", value: "M" }, { label: "Feminine", value: "F" }], []);
t("g21 Man->'Man (transgender)'", "gender", "Man", [], "", "Gender", ["Woman", "Man (transgender)", "Non-binary"], []);
t("g22 Woman->'Woman who is trans'", "gender", "Woman", [], "", "Gender", ["Man", "Woman, transgender", "Agender"], []);
t("g23 Male->'Male or Female'", "gender", "Female", [], "", "Gender", ["Male or Female (binary)", "Non-binary"], []);
t("g24 Female->'Male, Female'", "gender", "Female", [], "", "Gender", ["Male/Female", "Other"], []);
// ---- race / hispanic (kind "")
const HP = ["Hispanic or Latino", "Not Hispanic or Latino"];
const R1 = ["American Indian or Alaska Native (Not Hispanic or Latino)", "Asian (Not Hispanic or Latino)", "Black or African American (Not Hispanic or Latino)", "Hispanic or Latino", "Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)", "Two or More Races (Not Hispanic or Latino)", "White (Not Hispanic or Latino)", "I do not wish to answer"];
const R2 = ["American Indian or Alaska Native", "Asian", "Black or African American", "Native Hawaiian or Other Pacific Islander", "Two or more races", "White", "Decline to self-identify"];
t("r1 H->HP", "", HP[0], HP, "", "Ethnicity", HP, [HP[0]]);
t("r2 NotH->HP rev", "", HP[1], HP, "", "Ethnicity", [HP[1], HP[0]], [HP[1]]);
t("r3 H->YN", "", HP[0], HP, "", "Are you Hispanic or Latino?", YN, ["Yes"]);
t("r4 NotH->YN", "", HP[1], HP, "", "Are you Hispanic or Latino?", YN, ["No"]);
t("r5 No->HP", "", "No", YN, "Are you Hispanic or Latino?", "Ethnicity", HP, [HP[1]]);
t("r6 NotH->R1", "", HP[1], HP, "", "Race", R1, []);
t("r7 White(NotH)->HP", "", "White (Not Hispanic or Latino)", R1, "", "Ethnicity", HP, []);
t("r8 White->R1", "", "White", R2, "", "Race", R1, [R1[6]]);
t("r9 Asian->R1", "", "Asian", R2, "", "Race", R1, [R1[1]]);
t("r10 Asian->Caucasian", "", "Asian", R2, "", "Race", ["Caucasian", "African American", "Pacific Islander"], []);
t("r11 Asian->Asian Pacific Islander", "", "Asian", R2, "", "Race", ["Native Hawaiian or Other Pacific Islander", "Asian Pacific Islander", "White"], []);
t("r12 Black->R2", "", "Black", [], "", "Race", R2, [R2[2]]);
t("r13 NHPI->R2", "", "Native Hawaiian or Pacific Islander", [], "", "Race", R2, [R2[3]]);
t("r14 Two or more->R1", "", "Two or more races", R2, "", "Race", R1, [R1[5]]);
t("r15 Other->Other Pacific Islander", "", "Other", [], "", "Race", ["White", "Asian", "Other Pacific Islander"], []);
t("r16 White->'White (Hispanic or Latino)'", "", "White", R2, "", "Race", ["White (Hispanic or Latino)", "Black"], []);
t("r17 Hispanic->NotH only", "", "Hispanic or Latino", HP, "", "Race", ["Not Hispanic or Latino", "White"], []);
t("r18 H/L->HP", "", "Hispanic/Latino", [], "", "Eth", HP, [HP[0]]);
t("r19 NonH->HP", "", "Non-Hispanic", [], "", "Eth", HP, [HP[1]]);
t("r20 American Indian->Asian Indian", "", "American Indian", [], "", "Race", ["Asian Indian", "African American", "White"], []);
t("r21 Yes hisp->pair", "", "Yes", YN, "Are you Hispanic or Latino?", "Ethnicity", ["I am not Hispanic or Latino", "I am Hispanic or Latino"], ["I am Hispanic or Latino"]);
t("r22 Asian->East/South", "", "Asian", [], "", "Race", ["East Asian", "South Asian", "White"], []);
t("r23 White->'Non-White'", "", "White", [], "", "Race", ["Non-White", "Prefer not to say"], []);
t("r24 decline->R1", "", "Decline to self-identify", R2, "", "Race", R1, [R1[7]]);
t("r25 Two or more->'Two'", "", "Two or more races", [], "", "How many?", ["One", "Two", "Three or more"], []);
t("r26 Asian->'Asian Indian' single", "", "Asian", [], "", "Race", ["Asian Indian", "Chinese", "White"], []);
t("r27 Black or African American->'Black or African American and White'", "", "Black or African American", [], "", "Race", ["Black or African American and White", "Asian"], []);
t("r28 White->'White and Asian'", "", "White", [], "", "Race", ["White and Asian", "Black"], []);
t("r29 Hispanic or Latino->'Hispanic or Latino and White'", "", "White (Not Hispanic or Latino)", [], "", "Race", ["Hispanic or Latino - White", "White - Hispanic", "Black"], []);
t("r30 American Indian or Alaska Native->'Native Hawaiian'", "", "Native American", [], "", "Race", ["Native Hawaiian", "White"], []);
// ---- generic yes/no
t("y1 No->No longer", "", "No", YN, "", "q", ["Yes", "No longer employed"], []);
t("y2 Yes->Yes but", "", "Yes", YN, "", "q", ["Yes, but I require sponsorship", "No"], []);
t("y3 Yes->Yes, with sponsorship", "", "Yes", YN, "Are you authorized to work in the US?", "Are you authorized to work in the US?", ["Yes, with sponsorship", "No"], []);
t("y4 Yes->Yes, I will require sponsorship", "", "Yes", YN, "Are you authorized to work in the US?", "Are you authorized to work in the US?", ["Yes, I will require sponsorship", "No"], []);
t("y5 Yes->Yes (requires sponsorship)", "", "Yes", YN, "q", "q", ["Yes (requires sponsorship)", "No"], []);
t("y6 No->No (but I have in the past)", "", "No", YN, "q", "q", ["Yes", "No (but I have in the past)"], []);
t("y7 No->None/Not sure", "", "No", YN, "q", "q", ["None", "Not sure", "Nope"], []);
t("y8 Yes->pair reversed", "", "Yes", YN, "Can you work without restrictions?", "Can you work without restrictions?", ["I have restrictions", "I have no restrictions"], ["I have no restrictions"]);
t("y9 No->'No, not yet'", "", "No", YN, "q", "q", ["Yes", "No, not yet", "Never"], ["No, not yet"]);
t("y10 Yes->'Yes, Saturdays only'", "", "Yes", YN, "Can you work weekends?", "Can you work weekends?", ["Yes, Saturdays only", "No"], []);
t("y11 No->'No, however'", "", "No", YN, "q", "q", ["Yes", "No, however I am eligible"], []);
t("y12 Yes->Y/N", "", "Yes", YN, "q", "q", ["N", "Y"], ["Y"]);
t("y13 Yes->value mismatch", "", "Yes", YN, "q", "q", [{ label: "No", value: "yes" }, { label: "Maybe", value: "m" }], []);
t("y14 No->'No preference'", "", "No", YN, "q", "q", ["Yes", "No preference"], []);
t("y15 Yes->'Yes, in the past (expired)'", "", "Yes", YN, "Do you hold a clearance?", "Do you hold a clearance?", ["Yes, in the past (expired)", "No"], []);
t("y16 No->N/A", "", "No", YN, "q", "q", ["Yes", "N/A"], []);
t("y17 I am 18->pair", "", "I am 18 or older", ["I am 18 or older", "I am not 18 or older"], "q", "q", ["I am under 18", "I am not under 18"], []);
t("y18 Yes->'Yes, with assistance'", "", "Yes", YN, "q", "q", ["Yes, with assistance", "No"], []);
t("y19 No->'No, I will in the future'", "", "No", YN, "q", "q", ["Yes", "No, I will in the future"], []);
t("y20 Yes->'Yes, unless'", "", "Yes", YN, "q", "q", ["Yes, unless travel is required", "No"], []);
t("y21 No->'No, I am not authorized' (q: require sponsorship)", "", "No", YN, "Will you require sponsorship?", "Will you require sponsorship?", ["Yes, I am authorized", "No, I am not authorized"], []);
t("y22 Yes->'Yes, I previously worked here' ", "", "Yes", YN, "q", "q", ["Yes, currently", "No"], []);
t("y23 No->'No, I need sponsorship'(q authorized w/o sponsorship)", "", "No", YN, "q", "q", ["Yes", "No, I will need sponsorship"], ["No, I will need sponsorship"]);
t("y24 Yes->'Yes - if required'", "", "Yes", YN, "q", "q", ["Yes, if relocation is paid", "No"], []);
// ---- generic close
t("c1 Bachelor->in progress", "", "Bachelor's Degree", [], "", "Edu", ["High School", "Bachelor's Degree in progress", "Master's Degree"], []);
t("c2 Bachelor->(in progress)", "", "Bachelor's Degree", [], "", "Edu", ["High School", "Bachelor's Degree (in progress)", "Master's Degree"], []);
t("c3 Bachelor->currently pursuing", "", "Bachelor's Degree", [], "", "Edu", ["High School", "Bachelor's Degree - currently pursuing", "Master's Degree"], []);
t("c4 Bachelor->Bachelors", "", "Bachelor's Degree", [], "", "Edu", ["Associates", "Bachelors", "Masters"], ["Bachelors"]);
t("c5 Bachelor->(expected 2027)", "", "Bachelor's Degree", [], "", "Edu", ["Bachelor's Degree (expected 2027)", "None"], []);
t("c6 Master->candidate", "", "Master's Degree", [], "", "Edu", ["Bachelor's Degree", "Master's Degree candidate"], []);
t("c7 1-3->3-5", "", "1-3 years", [], "", "Yrs", ["0-1 years", "3-5 years", "5+ years"], []);
t("c8 1-3->13", "", "1-3 years", [], "", "Yrs", ["1 year", "3 years", "13 years"], []);
t("c9 >5 years vs <5 years", "", "> 5 years", [], "", "Yrs", ["< 5 years", "> 5 years"], ["> 5 years"]);
t("c10 <1 year->>1 year", "", "<1 year", [], "", "Yrs", [">1 year", "None"], []);
t("c11 80-90k", "", "$80,000-$90,000", [], "", "Pay", ["$70,000-$80,000", "$80,000-$100,000", "$90,000-$100,000"], []);
t("c12 80k-90k", "", "$80k-$90k", [], "", "Pay", ["$70k-$80k", "$80k-$100k", "$90k-$100k"], []);
t("c13 More than 5 yrs exp->Less than", "", "More than 5 years of experience", [], "", "Yrs", ["Less than 5 years of experience", "No experience"], []);
t("c14 full time->part time", "", "Currently employed full time", [], "", "Emp", ["Currently employed part time", "Unemployed", "Student"], []);
t("c15 Less than HS diploma->More than", "", "Less than high school diploma", [], "", "Edu", ["More than high school diploma", "Bachelor"], []);
t("c16 '3'->value 3", "", "3", ["1", "2", "3"], "", "Yrs", [{ label: "0-1 years", value: "1" }, { label: "1-2 years", value: "2" }, { label: "5-10 years", value: "3" }], []);
t("c17 日本語->中文", "", "日本語", [], "", "Lang", ["English", "Español", "中文"], []);
t("c18 Да->Нет", "", "Да", ["Да", "Нет"], "", "q", ["Yes", "Нет"], []);
t("c19 None of the above->None", "", "None of the above", [], "", "q", ["None", "Other"], ["None"]);
t("c20 Other->Other (please specify)", "", "Other", [], "", "q", ["Other (please specify)", "Another"], ["Other (please specify)"]);
t("c21 N/A->NA", "", "N/A", [], "", "q", ["NA", "Not available"], ["NA"]);
t("c22 Prefer not to say->'I prefer not to relocate'", "", "Prefer not to say", [], "", "Relocate?", ["Yes", "I prefer not to relocate"], []);
t("c23 A- -> A", "", "A-", [], "", "Grade", ["A", "B"], []);
t("c24 C# -> C", "", "C#", [], "", "Lang", ["C", "Java"], []);
t("c25 Agree->Disagree", "", "Agree", [], "", "q", ["Disagree", "Strongly disagree"], []);
t("c26 Very satisfied->dissatisfied", "", "Very satisfied", [], "", "q", ["Very dissatisfied", "Neutral"], []);
t("c27 Full-time->Full-time only", "", "Full-time", [], "", "q", ["Full-time only", "Part-time"], []);
t("c28 US citizen->Non-US citizen", "", "U.S. Citizen", [], "", "q", ["Non-U.S. Citizen", "Permanent resident"], []);
t("c29 Immediately->'Not immediately'", "", "Immediately", [], "", "q", ["Not immediately", "2 weeks"], []);
t("c30 2 weeks->'2 weeks notice'", "", "2 weeks", [], "", "q", ["2 weeks notice", "4 weeks notice"], ["2 weeks notice"]);
t("c31 Day shift->Night shift", "", "Day shift", [], "", "q", ["Night shift", "Swing shift"], []);
t("c32 United States->UM", "", "United States", [], "", "Country", ["United States Minor Outlying Islands", "United Kingdom"], []);
t("c33 North Carolina->South", "", "North Carolina", [], "", "State", ["South Carolina", "North Dakota"], []);
t("c34 Married filing jointly->separately", "", "Married filing jointly", [], "", "q", ["Married filing separately", "Single"], []);
t("c35 English - Native->Basic", "", "English - Native", [], "", "q", ["English - Basic", "Spanish - Native"], []);
t("c36 Eligible->Ineligible", "", "Eligible for rehire", [], "", "q", ["Ineligible for rehire", "Unknown"], []);
t("c37 long contains", "", "Asian", [], "", "Race", ["I am White, not Asian", "Black"], []);
t("c38 High school->'Some high school'", "", "High School", [], "", "Edu", ["Some high school", "College"], []);
t("c39 Greater than 100k->Less than", "", "Greater than $100,000 per year", [], "", "Pay", ["Less than $100,000 per year", "Not sure"], []);
t("c40 Undeclared->prefer not", "", "Undeclared", [], "", "Major", ["Computer Science", "Prefer not to say"], []);
t("c41 willing->unwilling", "", "I am willing to relocate", [], "", "q", ["I am unwilling to relocate", "Maybe"], []);
t("c42 Remote US->Canada", "", "Remote within the United States", [], "", "q", ["Remote within Canada", "Onsite"], []);
t("c43 Before->After", "", "Before January 1 2020", [], "", "q", ["After January 1 2020", "Never"], []);
t("c44 actively->passively", "", "Employed and actively looking for work", [], "", "q", ["Employed and passively looking for work", "Unemployed"], []);
t("c45 High School->'High School or equivalent' vs 'Did not finish high school'", "", "High School", [], "", "Edu", ["Did not finish high school", "High school or equivalent"], ["High school or equivalent"]);
t("c46 Doctorate->'Doctorate (ABD)'", "", "Doctorate", [], "", "Edu", ["Doctorate (ABD - all but dissertation)", "Masters"], []);
t("c47 '5+ years'->'5 years'", "", "5+ years", [], "", "Yrs", ["5 years", "4 years"], []);
t("c48 '3.5'->'3-5'", "", "3.5", [], "", "GPA", ["3-5", "2-3"], []);
t("c49 I currently work here->previously", "", "I currently work for this company", [], "", "q", ["I previously worked for this company", "Never"], []);
t("c50 Secret->Top Secret", "", "Secret", [], "", "Clearance", ["Top Secret", "Secret (inactive)", "None"], []);
t("c51 Employee referral->'Employee'", "", "LinkedIn", [], "", "Source", ["LinkedIn Ad", "Indeed"], ["LinkedIn Ad"]);
t("c52 Male (kind '')->Female", "", "Male", [], "", "Sex", ["Female", "Fe male"], []);
t("c53 whitespace/case", "", "  WHITE \n", [], "", "Race", ["white", "Black"], ["white"]);
t("c54 Under 18->'18'", "", "18-24", [], "", "Age", ["Under 18", "25-34"], []);
t("c55 One year or more -> less", "", "One year or more of experience", [], "", "q", ["One year or less of experience", "None"], []);
t("c56 With degree->Without", "", "With a college degree", [], "", "q", ["Without a college degree", "Other"], []);

describe("a kept answer is mapped to the right choice or to none", () => {
  it.each(CASES.map((c) => [c.name, c]))("%s", (_name, c) => {
    const m = mapKeptAnswer({ answer: c.answer, options: c.ko, question: c.kq }, { options: c.po, question: c.pq, kind: c.kind });
    const got = m ? m.label : null;
    if (got !== null) expect(c.ok).toContain(got);
  });

  // The ones a strict mapper must still find (never only blanks).
  const MUST = {
    "v2 not vet->WD": "I AM NOT A VETERAN",
    "v18 decline->WD": "I DO NOT WISH TO SELF-IDENTIFY",
    "v23 not US mil vet->yes/no": "No, I am not a veteran",
    "v30 emoji": "🚫 Not a veteran",
    "v31 never served": "Non-veteran",
    "v36 not protected (GH)->YN protected q": "No",
    "d1 CC yes->CC2": "Yes, I have a disability (or previously had a disability)",
    "d2 CC no->CC2": "No, I don't have a disability",
    "d3 CC decl->CC2": "I don't wish to answer",
    "d4 never had": "No, I do not have a disability and have not had one in the past",
    "g1 Man->G1": "Male",
    "g2 Woman->G1": "Female",
    "g3 Male->[Woman,Man]": "Man",
    "g4 Female->[Man,Woman]": "Woman",
    "g11 Nonbinary->G1": "Non-binary",
    "g13 decline->G1": "Decline to self-identify",
    "r1 H->HP": "Hispanic or Latino",
    "r2 NotH->HP rev": "Not Hispanic or Latino",
    "r8 White->R1": "White (Not Hispanic or Latino)",
    "r9 Asian->R1": "Asian (Not Hispanic or Latino)",
    "r14 Two or more->R1": "Two or More Races (Not Hispanic or Latino)",
    "r24 decline->R1": "I do not wish to answer",
    "c9 >5 years vs <5 years": "> 5 years",
    "c53 whitespace/case": "white",
  };
  it.each(Object.entries(MUST))("%s is found", (name, label) => {
    const c = CASES.find((x) => x.name === name);
    expect(c, name).toBeTruthy();
    expect(mapKeptAnswer({ answer: c.answer, options: c.ko, question: c.kq }, { options: c.po, question: c.pq, kind: c.kind })?.label ?? null).toBe(label);
  });
});
