"""A Social Security number is never saved, in any form or any box (spec 093)

Revision ID: o093a1b2c3d4
Revises: n092a1b2c3d4
Create Date: 2026-12-24

Spec 092 made the database refuse an answer shaped three-two-four. Three
attackers then showed what that rule does not see: nine plain digits under a
box called "Number", a masked one ("XXX-XX-6789"), digits of another script,
a look-alike dash, an unseen character inside the number, and the text
beside an answer (its question, a custom field's label, a note).

This migration gives the database its own copy of the app's rule, as SQL
functions, and holds every answer table to it. ADDITIVE ONLY: no table and
no column is dropped or emptied; the 092 constraints stay.

1. FUNCTIONS (Postgres): ``je_ssn_fold``, ``je_has_ssn``,
   ``je_ssn_answer``, ``je_ssn_json``. They only FIND a number; none of them
   rewrites text. Written by
   ``app.services.ssn_guard.pg_functions()`` and FROZEN below as they were
   on the day of this migration (a later change to the rule needs a new
   migration; ``tests/test_migration_no_ssn_093.py`` fails until it has
   one). Narrower than the app's rule on purpose: whatever the database
   refuses, the app has already refused, so a CHECK is never the first to
   say no.

2. SCRUB, so that step 3 can never fail a deploy. Each table is locked
   against writes first (a moment: they are small). In an answer column, a
   long answer (over 40 characters) that only MENTIONS a number has the
   number alone replaced; any other answer the rule refuses goes
   (``profile_answers``, ``custom_answers``, ``taught_fields``,
   ``profile_facts``: the row; ``profile_answer_history``: the value is
   blanked, the row stays). In a text column beside an answer the number
   alone is replaced; a profile field that is one goes blank.

   Every rewrite is done by the app's own rule, row by row
   (``ssn_guard.scrub_ssn``, by primary key): the database finds the rows,
   Python replaces the number, and every other character of the text stays
   exactly as it was (an accent, a long dash, an emoji). The database's own
   fold is never used to rewrite: it would change those too.

   Saved jobs and résumés are NOT touched by this migration, and get no
   CHECK: a note on a saved job is the owner's own text.

   The live answer tables were counted on 2026-12-24: 0 nine-digit or masked
   values, so nothing existing is expected to change. Only how many rows
   changed is ever printed, never a value.

3. CHECK. Each answer column: ``NOT je_ssn_answer(answer, what was
   asked)``: the shape, a masked one, three-two-four with any marks, and a
   whole answer of nine digits unless the row's own words say a phone, a ZIP
   or postal code, pay, or an employee or order style number. A table that
   does not say what was asked beside the answer (a custom field's answer,
   a history row) is held to everything but the nine-digit rule; the app
   applies that one, knowing the field's label. Each text column listed in
   ``TEXTS``: ``NOT je_has_ssn(text)``. Created NOT VALID, then VALIDATEd.

4. THE 092 CHECK, made again on the two tables whose answers are JSON
   (``profile_answers``, ``profile_answer_history``). As 092 wrote it, it
   read half of an emoji's escape as digits, so an answer like an emoji
   right before a date was refused by the database though the app allows
   it. Dropped and added again with today's reader (NOT VALID, then
   VALIDATE), after the scrub above.

SQLite (the tests) has no such functions: there this migration does
nothing; the app's own net and the scrub at start do the work.

Offline (``--sql``): the rewrites of step 2 need Python and are left out;
run this migration online.

Downgrade drops the 093 constraints and the functions: what was scrubbed
stays scrubbed, and the 092 CHECK stays as step 4 made it.
"""

import logging

import sqlalchemy as sa

from alembic import op

revision = "o093a1b2c3d4"
down_revision = "n092a1b2c3d4"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

FUNCTION_NAMES = (
    "je_ssn_answer(text, text)",
    "je_has_ssn(text)",
    "je_ssn_json(json, boolean)",
    "je_ssn_fold(text)",
)

# The rule, frozen (app.services.ssn_guard.pg_functions() on 2026-12-24).
FUNCTIONS = (
    "CREATE OR REPLACE FUNCTION je_ssn_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT CASE WHEN t ~ '[^[:ascii:]]|[\\u0001-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]' THEN translate(regexp_replace(t, '[\\u0001-\\u0008\\u000e-\\u001b\\u007f-\\u0084\\u0086-\\u009f\\u0300-\\u036f\\u0483-\\u0489\\u061c\\u115f-\\u1160\\u17b4-\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u20d0-\\u20ff\\u3164\\ufe00-\\ufe0f\\ufe20-\\ufe2f\\ufeff\\uffa0\\ufff9-\\ufffb\\U0001bca0-\\U0001bca3\\U0001d173-\\U0001d17a\\U000e0000-\\U000e0fff]', '', 'g'), U&'\\000B\\000C\\001C\\001D\\001E\\001F\\0085\\00A0\\00AA\\00AF\\00B2\\00B3\\00B7\\00B9\\00BA\\00D7\\017F\\02B0\\02B2\\02B3\\02B7\\02B8\\02D7\\02E1\\02E2\\02E3\\037E\\0387\\03A7\\03C7\\0425\\0445\\058A\\05BE\\060C\\0660\\0661\\0662\\0663\\0664\\0665\\0666\\0667\\0668\\0669\\066D\\06F0\\06F1\\06F2\\06F3\\06F4\\06F5\\06F6\\06F7\\06F8\\06F9\\07C0\\07C1\\07C2\\07C3\\07C4\\07C5\\07C6\\07C7\\07C8\\07C9\\0966\\0967\\0968\\0969\\096A\\096B\\096C\\096D\\096E\\096F\\09E6\\09E7\\09E8\\09E9\\09EA\\09EB\\09EC\\09ED\\09EE\\09EF\\0A66\\0A67\\0A68\\0A69\\0A6A\\0A6B\\0A6C\\0A6D\\0A6E\\0A6F\\0AE6\\0AE7\\0AE8\\0AE9\\0AEA\\0AEB\\0AEC\\0AED\\0AEE\\0AEF\\0B66\\0B67\\0B68\\0B69\\0B6A\\0B6B\\0B6C\\0B6D\\0B6E\\0B6F\\0BE6\\0BE7\\0BE8\\0BE9\\0BEA\\0BEB\\0BEC\\0BED\\0BEE\\0BEF\\0C66\\0C67\\0C68\\0C69\\0C6A\\0C6B\\0C6C\\0C6D\\0C6E\\0C6F\\0CE6\\0CE7\\0CE8\\0CE9\\0CEA\\0CEB\\0CEC\\0CED\\0CEE\\0CEF\\0D66\\0D67\\0D68\\0D69\\0D6A\\0D6B\\0D6C\\0D6D\\0D6E\\0D6F\\0DE6\\0DE7\\0DE8\\0DE9\\0DEA\\0DEB\\0DEC\\0DED\\0DEE\\0DEF\\0E50\\0E51\\0E52\\0E53\\0E54\\0E55\\0E56\\0E57\\0E58\\0E59\\0ED0\\0ED1\\0ED2\\0ED3\\0ED4\\0ED5\\0ED6\\0ED7\\0ED8\\0ED9\\0F20\\0F21\\0F22\\0F23\\0F24\\0F25\\0F26\\0F27\\0F28\\0F29\\1040\\1041\\1042\\1043\\1044\\1045\\1046\\1047\\1048\\1049\\1090\\1091\\1092\\1093\\1094\\1095\\1096\\1097\\1098\\1099\\1400\\1680\\17E0\\17E1\\17E2\\17E3\\17E4\\17E5\\17E6\\17E7\\17E8\\17E9\\1806\\1810\\1811\\1812\\1813\\1814\\1815\\1816\\1817\\1818\\1819\\1946\\1947\\1948\\1949\\194A\\194B\\194C\\194D\\194E\\194F\\19D0\\19D1\\19D2\\19D3\\19D4\\19D5\\19D6\\19D7\\19D8\\19D9\\1A80\\1A81\\1A82\\1A83\\1A84\\1A85\\1A86\\1A87\\1A88\\1A89\\1A90\\1A91\\1A92\\1A93\\1A94\\1A95\\1A96\\1A97\\1A98\\1A99\\1B50\\1B51\\1B52\\1B53\\1B54\\1B55\\1B56\\1B57\\1B58\\1B59\\1BB0\\1BB1\\1BB2\\1BB3\\1BB4\\1BB5\\1BB6\\1BB7\\1BB8\\1BB9\\1C40\\1C41\\1C42\\1C43\\1C44\\1C45\\1C46\\1C47\\1C48\\1C49\\1C50\\1C51\\1C52\\1C53\\1C54\\1C55\\1C56\\1C57\\1C58\\1C59\\1D2C\\1D2E\\1D30\\1D31\\1D33\\1D34\\1D35\\1D36\\1D37\\1D38\\1D39\\1D3A\\1D3C\\1D3E\\1D3F\\1D40\\1D41\\1D42\\1D43\\1D47\\1D48\\1D49\\1D4D\\1D4F\\1D50\\1D52\\1D56\\1D57\\1D58\\1D5B\\1D62\\1D63\\1D64\\1D65\\1D9C\\1DA0\\1DBB\\1FEF\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2010\\2011\\2012\\2013\\2014\\2015\\2016\\2023\\2024\\2027\\2028\\2029\\202F\\2043\\2044\\204E\\2053\\2055\\205F\\2070\\2071\\2074\\2075\\2076\\2077\\2078\\2079\\207A\\207B\\207C\\207D\\207E\\207F\\2080\\2081\\2082\\2083\\2084\\2085\\2086\\2087\\2088\\2089\\208A\\208B\\208C\\208D\\208E\\2090\\2091\\2092\\2093\\2095\\2096\\2097\\2098\\2099\\209A\\209B\\209C\\2102\\210A\\210B\\210C\\210D\\210E\\2110\\2111\\2112\\2113\\2115\\2119\\211A\\211B\\211C\\211D\\2124\\2128\\212A\\212C\\212D\\212F\\2130\\2131\\2133\\2134\\2139\\2145\\2146\\2147\\2148\\2149\\2160\\2164\\2169\\216C\\216D\\216E\\216F\\2170\\2174\\2179\\217C\\217D\\217E\\217F\\2212\\2215\\2217\\2219\\2223\\223C\\229B\\22C5\\2460\\2461\\2462\\2463\\2464\\2465\\2466\\2467\\2468\\2474\\2475\\2476\\2477\\2478\\2479\\247A\\247B\\247C\\2488\\2489\\248A\\248B\\248C\\248D\\248E\\248F\\2490\\24B6\\24B7\\24B8\\24B9\\24BA\\24BB\\24BC\\24BD\\24BE\\24BF\\24C0\\24C1\\24C2\\24C3\\24C4\\24C5\\24C6\\24C7\\24C8\\24C9\\24CA\\24CB\\24CC\\24CD\\24CE\\24CF\\24D0\\24D1\\24D2\\24D3\\24D4\\24D5\\24D6\\24D7\\24D8\\24D9\\24DA\\24DB\\24DC\\24DD\\24DE\\24DF\\24E0\\24E1\\24E2\\24E3\\24E4\\24E5\\24E6\\24E7\\24E8\\24E9\\24EA\\24F5\\24F6\\24F7\\24F8\\24F9\\24FA\\24FB\\24FC\\24FD\\24FF\\2500\\2501\\2573\\2588\\2591\\2592\\2593\\25A0\\25A1\\25AA\\25AB\\25C6\\25C7\\25C9\\25CB\\25CF\\25E6\\26AB\\2715\\2716\\2731\\2732\\2733\\2768\\2769\\276A\\276B\\2776\\2777\\2778\\2779\\277A\\277B\\277C\\277D\\277E\\2780\\2781\\2782\\2783\\2784\\2785\\2786\\2787\\2788\\278A\\278B\\278C\\278D\\278E\\278F\\2790\\2791\\2792\\2796\\2800\\2981\\2B1B\\2B1C\\2B24\\2C7C\\2C7D\\2E17\\2E1A\\2E31\\2E3A\\2E3B\\2E40\\3000\\3001\\3002\\3007\\301C\\3030\\30A0\\30FB\\30FC\\A620\\A621\\A622\\A623\\A624\\A625\\A626\\A627\\A628\\A629\\A7F2\\A7F3\\A7F4\\A8D0\\A8D1\\A8D2\\A8D3\\A8D4\\A8D5\\A8D6\\A8D7\\A8D8\\A8D9\\A900\\A901\\A902\\A903\\A904\\A905\\A906\\A907\\A908\\A909\\A9D0\\A9D1\\A9D2\\A9D3\\A9D4\\A9D5\\A9D6\\A9D7\\A9D8\\A9D9\\A9F0\\A9F1\\A9F2\\A9F3\\A9F4\\A9F5\\A9F6\\A9F7\\A9F8\\A9F9\\AA50\\AA51\\AA52\\AA53\\AA54\\AA55\\AA56\\AA57\\AA58\\AA59\\ABF0\\ABF1\\ABF2\\ABF3\\ABF4\\ABF5\\ABF6\\ABF7\\ABF8\\ABF9\\FB29\\FE10\\FE13\\FE14\\FE15\\FE16\\FE31\\FE32\\FE33\\FE34\\FE35\\FE36\\FE37\\FE38\\FE47\\FE48\\FE4D\\FE4E\\FE4F\\FE50\\FE52\\FE54\\FE55\\FE56\\FE57\\FE58\\FE59\\FE5A\\FE5B\\FE5C\\FE5F\\FE60\\FE61\\FE62\\FE63\\FE64\\FE65\\FE66\\FE68\\FE69\\FE6A\\FE6B\\FF01\\FF02\\FF03\\FF04\\FF05\\FF06\\FF07\\FF08\\FF09\\FF0A\\FF0B\\FF0C\\FF0D\\FF0E\\FF0F\\FF10\\FF11\\FF12\\FF13\\FF14\\FF15\\FF16\\FF17\\FF18\\FF19\\FF1A\\FF1B\\FF1C\\FF1D\\FF1E\\FF1F\\FF20\\FF21\\FF22\\FF23\\FF24\\FF25\\FF26\\FF27\\FF28\\FF29\\FF2A\\FF2B\\FF2C\\FF2D\\FF2E\\FF2F\\FF30\\FF31\\FF32\\FF33\\FF34\\FF35\\FF36\\FF37\\FF38\\FF39\\FF3A\\FF3B\\FF3C\\FF3D\\FF3E\\FF3F\\FF40\\FF41\\FF42\\FF43\\FF44\\FF45\\FF46\\FF47\\FF48\\FF49\\FF4A\\FF4B\\FF4C\\FF4D\\FF4E\\FF4F\\FF50\\FF51\\FF52\\FF53\\FF54\\FF55\\FF56\\FF57\\FF58\\FF59\\FF5A\\FF5B\\FF5C\\FF5D\\FF5E\\FF61\\FF65\\+0104A0\\+0104A1\\+0104A2\\+0104A3\\+0104A4\\+0104A5\\+0104A6\\+0104A7\\+0104A8\\+0104A9\\+0107A5\\+010D30\\+010D31\\+010D32\\+010D33\\+010D34\\+010D35\\+010D36\\+010D37\\+010D38\\+010D39\\+011066\\+011067\\+011068\\+011069\\+01106A\\+01106B\\+01106C\\+01106D\\+01106E\\+01106F\\+0110F0\\+0110F1\\+0110F2\\+0110F3\\+0110F4\\+0110F5\\+0110F6\\+0110F7\\+0110F8\\+0110F9\\+011136\\+011137\\+011138\\+011139\\+01113A\\+01113B\\+01113C\\+01113D\\+01113E\\+01113F\\+0111D0\\+0111D1\\+0111D2\\+0111D3\\+0111D4\\+0111D5\\+0111D6\\+0111D7\\+0111D8\\+0111D9\\+0112F0\\+0112F1\\+0112F2\\+0112F3\\+0112F4\\+0112F5\\+0112F6\\+0112F7\\+0112F8\\+0112F9\\+011450\\+011451\\+011452\\+011453\\+011454\\+011455\\+011456\\+011457\\+011458\\+011459\\+0114D0\\+0114D1\\+0114D2\\+0114D3\\+0114D4\\+0114D5\\+0114D6\\+0114D7\\+0114D8\\+0114D9\\+011650\\+011651\\+011652\\+011653\\+011654\\+011655\\+011656\\+011657\\+011658\\+011659\\+0116C0\\+0116C1\\+0116C2\\+0116C3\\+0116C4\\+0116C5\\+0116C6\\+0116C7\\+0116C8\\+0116C9\\+011730\\+011731\\+011732\\+011733\\+011734\\+011735\\+011736\\+011737\\+011738\\+011739\\+0118E0\\+0118E1\\+0118E2\\+0118E3\\+0118E4\\+0118E5\\+0118E6\\+0118E7\\+0118E8\\+0118E9\\+011950\\+011951\\+011952\\+011953\\+011954\\+011955\\+011956\\+011957\\+011958\\+011959\\+011C50\\+011C51\\+011C52\\+011C53\\+011C54\\+011C55\\+011C56\\+011C57\\+011C58\\+011C59\\+011D50\\+011D51\\+011D52\\+011D53\\+011D54\\+011D55\\+011D56\\+011D57\\+011D58\\+011D59\\+011DA0\\+011DA1\\+011DA2\\+011DA3\\+011DA4\\+011DA5\\+011DA6\\+011DA7\\+011DA8\\+011DA9\\+016A60\\+016A61\\+016A62\\+016A63\\+016A64\\+016A65\\+016A66\\+016A67\\+016A68\\+016A69\\+016AC0\\+016AC1\\+016AC2\\+016AC3\\+016AC4\\+016AC5\\+016AC6\\+016AC7\\+016AC8\\+016AC9\\+016B50\\+016B51\\+016B52\\+016B53\\+016B54\\+016B55\\+016B56\\+016B57\\+016B58\\+016B59\\+01D400\\+01D401\\+01D402\\+01D403\\+01D404\\+01D405\\+01D406\\+01D407\\+01D408\\+01D409\\+01D40A\\+01D40B\\+01D40C\\+01D40D\\+01D40E\\+01D40F\\+01D410\\+01D411\\+01D412\\+01D413\\+01D414\\+01D415\\+01D416\\+01D417\\+01D418\\+01D419\\+01D41A\\+01D41B\\+01D41C\\+01D41D\\+01D41E\\+01D41F\\+01D420\\+01D421\\+01D422\\+01D423\\+01D424\\+01D425\\+01D426\\+01D427\\+01D428\\+01D429\\+01D42A\\+01D42B\\+01D42C\\+01D42D\\+01D42E\\+01D42F\\+01D430\\+01D431\\+01D432\\+01D433\\+01D434\\+01D435\\+01D436\\+01D437\\+01D438\\+01D439\\+01D43A\\+01D43B\\+01D43C\\+01D43D\\+01D43E\\+01D43F\\+01D440\\+01D441\\+01D442\\+01D443\\+01D444\\+01D445\\+01D446\\+01D447\\+01D448\\+01D449\\+01D44A\\+01D44B\\+01D44C\\+01D44D\\+01D44E\\+01D44F\\+01D450\\+01D451\\+01D452\\+01D453\\+01D454\\+01D456\\+01D457\\+01D458\\+01D459\\+01D45A\\+01D45B\\+01D45C\\+01D45D\\+01D45E\\+01D45F\\+01D460\\+01D461\\+01D462\\+01D463\\+01D464\\+01D465\\+01D466\\+01D467\\+01D468\\+01D469\\+01D46A\\+01D46B\\+01D46C\\+01D46D\\+01D46E\\+01D46F\\+01D470\\+01D471\\+01D472\\+01D473\\+01D474\\+01D475\\+01D476\\+01D477\\+01D478\\+01D479\\+01D47A\\+01D47B\\+01D47C\\+01D47D\\+01D47E\\+01D47F\\+01D480\\+01D481\\+01D482\\+01D483\\+01D484\\+01D485\\+01D486\\+01D487\\+01D488\\+01D489\\+01D48A\\+01D48B\\+01D48C\\+01D48D\\+01D48E\\+01D48F\\+01D490\\+01D491\\+01D492\\+01D493\\+01D494\\+01D495\\+01D496\\+01D497\\+01D498\\+01D499\\+01D49A\\+01D49B\\+01D49C\\+01D49E\\+01D49F\\+01D4A2\\+01D4A5\\+01D4A6\\+01D4A9\\+01D4AA\\+01D4AB\\+01D4AC\\+01D4AE\\+01D4AF\\+01D4B0\\+01D4B1\\+01D4B2\\+01D4B3\\+01D4B4\\+01D4B5\\+01D4B6\\+01D4B7\\+01D4B8\\+01D4B9\\+01D4BB\\+01D4BD\\+01D4BE\\+01D4BF\\+01D4C0\\+01D4C1\\+01D4C2\\+01D4C3\\+01D4C5\\+01D4C6\\+01D4C7\\+01D4C8\\+01D4C9\\+01D4CA\\+01D4CB\\+01D4CC\\+01D4CD\\+01D4CE\\+01D4CF\\+01D4D0\\+01D4D1\\+01D4D2\\+01D4D3\\+01D4D4\\+01D4D5\\+01D4D6\\+01D4D7\\+01D4D8\\+01D4D9\\+01D4DA\\+01D4DB\\+01D4DC\\+01D4DD\\+01D4DE\\+01D4DF\\+01D4E0\\+01D4E1\\+01D4E2\\+01D4E3\\+01D4E4\\+01D4E5\\+01D4E6\\+01D4E7\\+01D4E8\\+01D4E9\\+01D4EA\\+01D4EB\\+01D4EC\\+01D4ED\\+01D4EE\\+01D4EF\\+01D4F0\\+01D4F1\\+01D4F2\\+01D4F3\\+01D4F4\\+01D4F5\\+01D4F6\\+01D4F7\\+01D4F8\\+01D4F9\\+01D4FA\\+01D4FB\\+01D4FC\\+01D4FD\\+01D4FE\\+01D4FF\\+01D500\\+01D501\\+01D502\\+01D503\\+01D504\\+01D505\\+01D507\\+01D508\\+01D509\\+01D50A\\+01D50D\\+01D50E\\+01D50F\\+01D510\\+01D511\\+01D512\\+01D513\\+01D514\\+01D516\\+01D517\\+01D518\\+01D519\\+01D51A\\+01D51B\\+01D51C\\+01D51E\\+01D51F\\+01D520\\+01D521\\+01D522\\+01D523\\+01D524\\+01D525\\+01D526\\+01D527\\+01D528\\+01D529\\+01D52A\\+01D52B\\+01D52C\\+01D52D\\+01D52E\\+01D52F\\+01D530\\+01D531\\+01D532\\+01D533\\+01D534\\+01D535\\+01D536\\+01D537\\+01D538\\+01D539\\+01D53B\\+01D53C\\+01D53D\\+01D53E\\+01D540\\+01D541\\+01D542\\+01D543\\+01D544\\+01D546\\+01D54A\\+01D54B\\+01D54C\\+01D54D\\+01D54E\\+01D54F\\+01D550\\+01D552\\+01D553\\+01D554\\+01D555\\+01D556\\+01D557\\+01D558\\+01D559\\+01D55A\\+01D55B\\+01D55C\\+01D55D\\+01D55E\\+01D55F\\+01D560\\+01D561\\+01D562\\+01D563\\+01D564\\+01D565\\+01D566\\+01D567\\+01D568\\+01D569\\+01D56A\\+01D56B\\+01D56C\\+01D56D\\+01D56E\\+01D56F\\+01D570\\+01D571\\+01D572\\+01D573\\+01D574\\+01D575\\+01D576\\+01D577\\+01D578\\+01D579\\+01D57A\\+01D57B\\+01D57C\\+01D57D\\+01D57E\\+01D57F\\+01D580\\+01D581\\+01D582\\+01D583\\+01D584\\+01D585\\+01D586\\+01D587\\+01D588\\+01D589\\+01D58A\\+01D58B\\+01D58C\\+01D58D\\+01D58E\\+01D58F\\+01D590\\+01D591\\+01D592\\+01D593\\+01D594\\+01D595\\+01D596\\+01D597\\+01D598\\+01D599\\+01D59A\\+01D59B\\+01D59C\\+01D59D\\+01D59E\\+01D59F\\+01D5A0\\+01D5A1\\+01D5A2\\+01D5A3\\+01D5A4\\+01D5A5\\+01D5A6\\+01D5A7\\+01D5A8\\+01D5A9\\+01D5AA\\+01D5AB\\+01D5AC\\+01D5AD\\+01D5AE\\+01D5AF\\+01D5B0\\+01D5B1\\+01D5B2\\+01D5B3\\+01D5B4\\+01D5B5\\+01D5B6\\+01D5B7\\+01D5B8\\+01D5B9\\+01D5BA\\+01D5BB\\+01D5BC\\+01D5BD\\+01D5BE\\+01D5BF\\+01D5C0\\+01D5C1\\+01D5C2\\+01D5C3\\+01D5C4\\+01D5C5\\+01D5C6\\+01D5C7\\+01D5C8\\+01D5C9\\+01D5CA\\+01D5CB\\+01D5CC\\+01D5CD\\+01D5CE\\+01D5CF\\+01D5D0\\+01D5D1\\+01D5D2\\+01D5D3\\+01D5D4\\+01D5D5\\+01D5D6\\+01D5D7\\+01D5D8\\+01D5D9\\+01D5DA\\+01D5DB\\+01D5DC\\+01D5DD\\+01D5DE\\+01D5DF\\+01D5E0\\+01D5E1\\+01D5E2\\+01D5E3\\+01D5E4\\+01D5E5\\+01D5E6\\+01D5E7\\+01D5E8\\+01D5E9\\+01D5EA\\+01D5EB\\+01D5EC\\+01D5ED\\+01D5EE\\+01D5EF\\+01D5F0\\+01D5F1\\+01D5F2\\+01D5F3\\+01D5F4\\+01D5F5\\+01D5F6\\+01D5F7\\+01D5F8\\+01D5F9\\+01D5FA\\+01D5FB\\+01D5FC\\+01D5FD\\+01D5FE\\+01D5FF\\+01D600\\+01D601\\+01D602\\+01D603\\+01D604\\+01D605\\+01D606\\+01D607\\+01D608\\+01D609\\+01D60A\\+01D60B\\+01D60C\\+01D60D\\+01D60E\\+01D60F\\+01D610\\+01D611\\+01D612\\+01D613\\+01D614\\+01D615\\+01D616\\+01D617\\+01D618\\+01D619\\+01D61A\\+01D61B\\+01D61C\\+01D61D\\+01D61E\\+01D61F\\+01D620\\+01D621\\+01D622\\+01D623\\+01D624\\+01D625\\+01D626\\+01D627\\+01D628\\+01D629\\+01D62A\\+01D62B\\+01D62C\\+01D62D\\+01D62E\\+01D62F\\+01D630\\+01D631\\+01D632\\+01D633\\+01D634\\+01D635\\+01D636\\+01D637\\+01D638\\+01D639\\+01D63A\\+01D63B\\+01D63C\\+01D63D\\+01D63E\\+01D63F\\+01D640\\+01D641\\+01D642\\+01D643\\+01D644\\+01D645\\+01D646\\+01D647\\+01D648\\+01D649\\+01D64A\\+01D64B\\+01D64C\\+01D64D\\+01D64E\\+01D64F\\+01D650\\+01D651\\+01D652\\+01D653\\+01D654\\+01D655\\+01D656\\+01D657\\+01D658\\+01D659\\+01D65A\\+01D65B\\+01D65C\\+01D65D\\+01D65E\\+01D65F\\+01D660\\+01D661\\+01D662\\+01D663\\+01D664\\+01D665\\+01D666\\+01D667\\+01D668\\+01D669\\+01D66A\\+01D66B\\+01D66C\\+01D66D\\+01D66E\\+01D66F\\+01D670\\+01D671\\+01D672\\+01D673\\+01D674\\+01D675\\+01D676\\+01D677\\+01D678\\+01D679\\+01D67A\\+01D67B\\+01D67C\\+01D67D\\+01D67E\\+01D67F\\+01D680\\+01D681\\+01D682\\+01D683\\+01D684\\+01D685\\+01D686\\+01D687\\+01D688\\+01D689\\+01D68A\\+01D68B\\+01D68C\\+01D68D\\+01D68E\\+01D68F\\+01D690\\+01D691\\+01D692\\+01D693\\+01D694\\+01D695\\+01D696\\+01D697\\+01D698\\+01D699\\+01D69A\\+01D69B\\+01D69C\\+01D69D\\+01D69E\\+01D69F\\+01D6A0\\+01D6A1\\+01D6A2\\+01D6A3\\+01D7CE\\+01D7CF\\+01D7D0\\+01D7D1\\+01D7D2\\+01D7D3\\+01D7D4\\+01D7D5\\+01D7D6\\+01D7D7\\+01D7D8\\+01D7D9\\+01D7DA\\+01D7DB\\+01D7DC\\+01D7DD\\+01D7DE\\+01D7DF\\+01D7E0\\+01D7E1\\+01D7E2\\+01D7E3\\+01D7E4\\+01D7E5\\+01D7E6\\+01D7E7\\+01D7E8\\+01D7E9\\+01D7EA\\+01D7EB\\+01D7EC\\+01D7ED\\+01D7EE\\+01D7EF\\+01D7F0\\+01D7F1\\+01D7F2\\+01D7F3\\+01D7F4\\+01D7F5\\+01D7F6\\+01D7F7\\+01D7F8\\+01D7F9\\+01D7FA\\+01D7FB\\+01D7FC\\+01D7FD\\+01D7FE\\+01D7FF\\+01E140\\+01E141\\+01E142\\+01E143\\+01E144\\+01E145\\+01E146\\+01E147\\+01E148\\+01E149\\+01E2F0\\+01E2F1\\+01E2F2\\+01E2F3\\+01E2F4\\+01E2F5\\+01E2F6\\+01E2F7\\+01E2F8\\+01E2F9\\+01E950\\+01E951\\+01E952\\+01E953\\+01E954\\+01E955\\+01E956\\+01E957\\+01E958\\+01E959\\+01F12B\\+01F12C\\+01F130\\+01F131\\+01F132\\+01F133\\+01F134\\+01F135\\+01F136\\+01F137\\+01F138\\+01F139\\+01F13A\\+01F13B\\+01F13C\\+01F13D\\+01F13E\\+01F13F\\+01F140\\+01F141\\+01F142\\+01F143\\+01F144\\+01F145\\+01F146\\+01F147\\+01F148\\+01F149\\+01FBF0\\+01FBF1\\+01FBF2\\+01FBF3\\+01FBF4\\+01FBF5\\+01FBF6\\+01FBF7\\+01FBF8\\+01FBF9', U&'        a-23\\20221oxshjrwy-lsx;\\2022XxXx--,0123456789*01234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789- 0123456789-012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABDEGHIJKLMNOPRTUWabdegkmoptuviruvcfz`           ------|\\2022.\\2022\\000A\\000A -/*~* 0i456789+-=()n0123456789+-=()aeoxhklmnpstCgHHHhIILlNPQRRRZZKBCeEFMoiDdeijIVXLCDMivxlcdm-/*\\2022|~*\\2022123456789123456789123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz01234567890--x\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022xx***()()123456789123456789123456789- \\2022\\2022\\2022\\2022jV--\\2022--- ,.0~--\\2022-0123456789CFQ012345678901234567890123456789012345678901234567890123456789+,:;!?--__(){}[]___,.;:?!-(){}#&*+-<>=\\\\$%@!\"#$%&''()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\\\]^_`abcdefghijklmnopqrstuvwxyz{|}~.\\20220123456789q0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzACDGJKNOPQSTUVWXYZabcdfhijklmnpqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABDEFGJKLMNOPQSTUVWXYabcdefghijklmnopqrstuvwxyzABDEFGIJKLMOSTUVWXYabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz01234567890123456789012345678901234567890123456789012345678901234567890123456789CRABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') ELSE t END $je$",
    "CREATE OR REPLACE FUNCTION je_has_ssn(t text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT t IS NOT NULL AND t ~ '[0-9xX*#_?]|[^[:ascii:]]' AND (je_ssn_fold(replace(t, U&'\\00AD', '')) ~ '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))' OR (position(U&'\\00AD' in t) > 0 AND je_ssn_fold(replace(t, U&'\\00AD', '-')) ~ '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))')) $je$",
    "CREATE OR REPLACE FUNCTION je_ssn_answer(answer text, words text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT answer IS NOT NULL AND answer <> '' AND (je_has_ssn(answer) OR (SELECT f ~ '^[^0-9A-Za-z]{0,3}[0-9]{3}[ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{1,3}[0-9]{2}[ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{1,3}[0-9]{4}[^0-9A-Za-z]{0,3}$' OR f ~ '^[^0-9A-Za-z]{0,3}[xX*#\\u2022_?nN]{3,}[^0-9A-Za-z]{0,3}[0-9]{4}[^0-9A-Za-z]{0,3}$' OR (f ~ '^[^0-9A-Za-z]{0,3}(?:[0-9][ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{0,3}){8}[0-9][^0-9A-Za-z]{0,3}$' AND f !~ '^[^0-9A-Za-z]{0,3}[0-9]{5}[-. ][0-9]{4}[^0-9A-Za-z]{0,3}$' AND f !~ '^[^0-9A-Za-z]{0,3}[0-9]{1,3}(?:,[0-9]{3})+\\.[0-9]{2}[^0-9A-Za-z]{0,3}$' AND d !~ '^(000|666)' AND d !~ '^...00' AND d !~ '0000$' AND lower(coalesce(words, '')) !~ '(phone|tel|t.l|tlf|mobil|mob|m.vil|cel|handy|rufnummer|portable|puhelin|gsm|fax|whats|contact|zip|post|plz|sala|sueldo|gehalt|wage|compensation|income|earnings|bonus|budget|revenue|quota|pay|rate|amount|emp|requisition|req|job|posting|position|vacancy|student|school|member|order|ref|application|badge|staff|personnel|vendor|supplier|customer|client|ticket|confirmation|tracking|npi|linked|git|invoice|transaction|payroll|clock|purchase|part|serial|model|sku|extension)') FROM (SELECT btrim(je_ssn_fold(replace(answer, U&'\\00AD', ''))) AS f, regexp_replace(je_ssn_fold(answer), '[^0-9]', '', 'g') AS d) AS x)) $je$",
    "CREATE OR REPLACE FUNCTION je_ssn_json(j json, whole boolean) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT CASE WHEN j IS NULL THEN NULL WHEN CAST(j AS text) ~ '(\\\\u0000|\\\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\\\u[dD][c-fC-F][0-9a-fA-F]{2})|(?<!\\\\u[dD][89abAB][0-9a-fA-F]{2})\\\\u[dD][c-fC-F][0-9a-fA-F]{2}|[0-9][eE][+-]?[0-9]{4,})' THEN regexp_replace(CAST(j AS text), '\\\\u[0-9a-fA-F]{4}', ' ', 'g') WHEN whole THEN CAST(CAST(j AS jsonb) AS text) ELSE CAST(j AS jsonb) #>> '{}' END $je$",
)

# What a profile answer's row says was asked: its field's own key and the
# keys it was kept under before. A custom field's label lives in another
# table, so the nine-digit rule is the app's there.
_PA_WORDS = (
    "CASE WHEN field_key LIKE 'custom.%' THEN 'phone' ELSE coalesce(field_key, '')"
    " || ' ' || coalesce(je_ssn_json(legacy_keys, true), '') END"
)
# table → ((answer column, is it JSON), ...), the words beside it, and
# whether a refused row goes ("row") or only its value ("value").
ANSWERS = {
    "custom_answers": (
        (("answer", False),),
        "coalesce(question_text, '') || ' ' || coalesce(question_key, '')",
        "row",
    ),
    "profile_facts": ((("answer", False),), "coalesce(question, '')", "row"),
    "taught_fields": (
        (("answer", False),),
        "coalesce(je_ssn_json(fingerprint, true), '')",
        "row",
    ),
    "profile_answers": ((("value", True), ("value_text", False)), _PA_WORDS, "row"),
    "profile_answer_history": (
        (("old_value", True), ("old_value_text", False), ("new_value", True)),
        "'phone'",
        "value",
    ),
}
# Text beside an answer, or typed by the user: never holds one either.
# (table, column, what a match becomes: "scrub" keeps the rest of the text,
# "blank" empties a profile field, which is filled into forms as it is.)
TEXTS = (
    ("custom_answers", "question_text", "scrub"),
    ("profile_facts", "question", "scrub"),
    ("profile_custom_fields", "label", "scrub"),
    ("profile_wordings", "original", "scrub"),
    ("application_profiles", "first_name", "blank"),
    ("application_profiles", "middle_name", "blank"),
    ("application_profiles", "last_name", "blank"),
    ("application_profiles", "preferred_name", "blank"),
    ("application_profiles", "preferred_last_name", "blank"),
    ("application_profiles", "phone", "blank"),
    ("application_profiles", "address_line1", "blank"),
    ("application_profiles", "address_line2", "blank"),
    ("application_profiles", "city", "blank"),
    ("application_profiles", "state", "blank"),
    ("application_profiles", "postal_code", "blank"),
    ("application_profiles", "country", "blank"),
    ("application_profiles", "notice_period", "blank"),
    ("application_profiles", "start_date", "blank"),
    ("application_profiles", "how_heard", "blank"),
)
LONG_TEXT = 40
# The 092 CHECK is made again on the tables whose answers are JSON (step 4).
REMADE_092 = ("profile_answers", "profile_answer_history")


def check_name(table: str) -> str:
    return f"ck_{table}_no_ssn_093"


def _text(column: str, is_json: bool) -> str:
    return f"je_ssn_json({column}, false)" if is_json else column


def answer_check(table: str, have: set[str] | None = None) -> str:
    """The CHECK's own expression for an answer table."""
    cols, words, _ = ANSWERS[table]
    tests = [
        f"NOT je_ssn_answer({_text(c, j)}, {words})"
        for c, j in cols
        if have is None or c in have
    ]
    return " AND ".join(tests)


def text_check(table: str, have: set[str] | None = None) -> str:
    tests = [
        f"NOT je_has_ssn({c})"
        for t, c, _ in TEXTS
        if t == table and (have is None or c in have)
    ]
    return " AND ".join(tests)


def _columns(bind, table: str) -> dict[str, dict] | None:
    """The table's columns as they are in this database (None: no such
    table; every listed column when only printing SQL)."""
    if op.get_context().as_sql:
        return None if table is None else {}
    insp = sa.inspect(bind)
    if table not in insp.get_table_names():
        return None
    return {c["name"]: c for c in insp.get_columns(table)}


def _run(sql: str) -> int:
    """One statement (no value of a user's is in any of them): how many
    rows it changed, or 0 when only printing SQL."""
    if op.get_context().as_sql:
        op.execute(sa.text(sql.replace(":", r"\:")))
        return 0
    return int(op.get_bind().exec_driver_sql(sql).rowcount or 0)


def _tables() -> list[str]:
    return sorted({*ANSWERS, *(t for t, _, _ in TEXTS)})


def _rewrite(bind, table: str, col: str, where: str = "") -> int:
    """Replace the number alone in one text column, by the app's own rule:
    the database finds the rows, Python rewrites each one by its key, and
    every other character of the text stays exactly as it was. Returns how
    many rows changed. Offline (``--sql``) there are no rows to read."""
    if op.get_context().as_sql:
        return 0
    from app.services.ssn_guard import scrub_ssn

    pk = sa.inspect(bind).get_pk_constraint(table).get("constrained_columns") or []
    if not pk:
        return 0
    t = sa.table(table, *[sa.column(k) for k in pk], sa.column(col))
    rows = bind.exec_driver_sql(
        f"SELECT {', '.join(pk)}, {col} FROM {table}"  # noqa: S608
        f" WHERE je_has_ssn({col}){where}"
    ).fetchall()
    n = 0
    for row in rows:
        old = row[-1]
        clean = scrub_ssn(old)
        if clean == old:
            continue
        keys = [t.c[k] == v for k, v in zip(pk, row[:-1], strict=True)]
        bind.execute(sa.update(t).where(*keys).values({col: clean}))
        n += 1
    return n


def _check_092(table: str, have: set[str] | None) -> str:
    """The 092 CHECK's own expression, with today's reader of a JSON value."""
    from app.services.ssn_guard import PG_SSN_SHAPE, pg_text

    return " AND ".join(
        f"{pg_text(c, is_json=j)} !~ '{PG_SSN_SHAPE}'"
        for c, j in ANSWERS[table][0]
        if have is None or c in have
    )


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    offline = op.get_context().as_sql
    for sql in FUNCTIONS:
        _run(sql)
    done: dict[str, int] = {}
    for table in _tables():
        have = _columns(bind, table)
        if have is None:
            continue  # a table this database does not have yet
        present = None if offline else set(have)
        _run(f"LOCK TABLE {table} IN SHARE ROW EXCLUSIVE MODE")
        n = 0
        # ── scrub: the text beside an answer ──
        for t, col, how in TEXTS:
            if t != table or (present is not None and col not in present):
                continue
            nullable = offline or bool(have[col]["nullable"])
            if how == "scrub":
                n += _rewrite(bind, table, col)
            if offline and how == "scrub":
                continue  # nothing was rewritten: never blank a whole text
            # A profile field that is one, and the rare text the app's rule
            # reads differently from the database's: blank.
            blank = "NULL" if nullable and how == "blank" else "''"
            n += _run(
                f"UPDATE {table} SET {col} = {blank} WHERE je_has_ssn({col})"  # noqa: S608
            )
        # ── scrub: the answers ──
        if table in ANSWERS:
            cols, words, goes = ANSWERS[table]
            cols = tuple((c, j) for c, j in cols if present is None or c in present)
            for c, j in cols:
                if j or goes != "row":
                    continue
                # A long answer that only mentions one: the number alone.
                n += _rewrite(
                    bind, table, c, f" AND char_length(btrim({c})) > {LONG_TEXT}"
                )
            bad = " OR ".join(f"je_ssn_answer({_text(c, j)}, {words})" for c, j in cols)
            if bad and goes == "row":
                n += _run(f"DELETE FROM {table} WHERE {bad}")  # noqa: S608
            elif bad:
                old = [(c, j) for c, j in cols if c.startswith("old_")]
                new = [(c, j) for c, j in cols if not c.startswith("old_")]
                for group in (old, new):
                    if not group:
                        continue
                    sets = ", ".join(f"{c} = NULL" for c, _ in group)
                    where = " OR ".join(
                        f"je_ssn_answer({_text(c, j)}, {words})" for c, j in group
                    )
                    n += _run(f"UPDATE {table} SET {sets} WHERE {where}")  # noqa: S608
        done[table] = n
        # ── check ──
        tests = [
            x
            for x in (
                answer_check(table, present) if table in ANSWERS else "",
                text_check(table, present),
            )
            if x
        ]
        if not tests:
            continue
        name = check_name(table)
        _run(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {name}")
        _run(
            f"ALTER TABLE {table} ADD CONSTRAINT {name}"
            f" CHECK ({' AND '.join(tests)}) NOT VALID"
        )
        _run(f"ALTER TABLE {table} VALIDATE CONSTRAINT {name}")
        # ── the 092 CHECK, made again with today's reader ──
        if table in REMADE_092:
            test = _check_092(table, present)
            if not test:
                continue
            old_name = f"ck_{table}_no_ssn"
            _run(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {old_name}")
            # Whatever today's reader refuses and the scrub above left (it
            # reads the same way, so nothing is expected): as that scrub does.
            if ANSWERS[table][2] == "row":
                done[table] += _run(f"DELETE FROM {table} WHERE NOT ({test})")  # noqa: S608
            else:
                sets = ", ".join(
                    f"{c} = NULL"
                    for c, _ in ANSWERS[table][0]
                    if present is None or c in present
                )
                done[table] += _run(
                    f"UPDATE {table} SET {sets} WHERE NOT ({test})"  # noqa: S608
                )
            _run(
                f"ALTER TABLE {table} ADD CONSTRAINT {old_name}"
                f" CHECK ({test}) NOT VALID"
            )
            _run(f"ALTER TABLE {table} VALIDATE CONSTRAINT {old_name}")
    # How many, never what.
    log.info(
        "093: scrubbed %s",
        ", ".join(f"{t}={n}" for t, n in sorted(done.items())) or "nothing",
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    for table in _tables():
        if _columns(bind, table) is None:
            continue
        _run(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {check_name(table)}")
    for name in FUNCTION_NAMES:
        _run(f"DROP FUNCTION IF EXISTS {name}")
