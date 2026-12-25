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

1. FUNCTIONS (Postgres): ``je_ssn_fold``, ``je_has_ssn``, ``je_ssn_scrub``,
   ``je_ssn_answer``, ``je_ssn_json``. Written by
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
   alone is replaced; a profile field that is one goes blank. The live
   answer tables were counted on 2026-12-24: 0 nine-digit or masked values,
   so nothing existing is expected to change. Only how many rows changed is
   ever printed, never a value.

3. CHECK. Each answer column: ``NOT je_ssn_answer(answer, what was
   asked)``: the shape, a masked one, three-two-four with any marks, and a
   whole answer of nine digits unless the row's own words say a phone, a ZIP
   or postal code, pay, or an employee or order style number. A table that
   does not say what was asked beside the answer (a custom field's answer,
   a history row) is held to everything but the nine-digit rule; the app
   applies that one, knowing the field's label. Each text column listed in
   ``TEXTS``: ``NOT je_has_ssn(text)``. Created NOT VALID, then VALIDATEd.

SQLite (the tests) has no such functions: there this migration does
nothing; the app's own net and the scrub at start do the work.

Downgrade drops the 093 constraints and the functions: what was scrubbed
stays scrubbed.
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
    "je_ssn_scrub(text)",
    "je_has_ssn(text)",
    "je_ssn_json(json, boolean)",
    "je_ssn_fold(text)",
)

# The rule, frozen (app.services.ssn_guard.pg_functions() on 2026-12-24).
FUNCTIONS = (
    "CREATE OR REPLACE FUNCTION je_ssn_fold(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT translate(regexp_replace(t, '[\\u0001-\\u0008\\u000e-\\u001b\\u007f-\\u0084\\u0086-\\u009f\\u0300-\\u036f\\u0483-\\u0489\\u061c\\u115f-\\u1160\\u17b4-\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u20d0-\\u20ff\\u3164\\ufe00-\\ufe0f\\ufe20-\\ufe2f\\ufeff\\uffa0\\ufff9-\\ufffb\\U0001bca0-\\U0001bca3\\U0001d173-\\U0001d17a\\U000e0000-\\U000e0fff]', '', 'g'), U&'\\0660\\0661\\0662\\0663\\0664\\0665\\0666\\0667\\0668\\0669\\06F0\\06F1\\06F2\\06F3\\06F4\\06F5\\06F6\\06F7\\06F8\\06F9\\07C0\\07C1\\07C2\\07C3\\07C4\\07C5\\07C6\\07C7\\07C8\\07C9\\0966\\0967\\0968\\0969\\096A\\096B\\096C\\096D\\096E\\096F\\09E6\\09E7\\09E8\\09E9\\09EA\\09EB\\09EC\\09ED\\09EE\\09EF\\0A66\\0A67\\0A68\\0A69\\0A6A\\0A6B\\0A6C\\0A6D\\0A6E\\0A6F\\0AE6\\0AE7\\0AE8\\0AE9\\0AEA\\0AEB\\0AEC\\0AED\\0AEE\\0AEF\\0B66\\0B67\\0B68\\0B69\\0B6A\\0B6B\\0B6C\\0B6D\\0B6E\\0B6F\\0BE6\\0BE7\\0BE8\\0BE9\\0BEA\\0BEB\\0BEC\\0BED\\0BEE\\0BEF\\0C66\\0C67\\0C68\\0C69\\0C6A\\0C6B\\0C6C\\0C6D\\0C6E\\0C6F\\0CE6\\0CE7\\0CE8\\0CE9\\0CEA\\0CEB\\0CEC\\0CED\\0CEE\\0CEF\\0D66\\0D67\\0D68\\0D69\\0D6A\\0D6B\\0D6C\\0D6D\\0D6E\\0D6F\\0DE6\\0DE7\\0DE8\\0DE9\\0DEA\\0DEB\\0DEC\\0DED\\0DEE\\0DEF\\0E50\\0E51\\0E52\\0E53\\0E54\\0E55\\0E56\\0E57\\0E58\\0E59\\0ED0\\0ED1\\0ED2\\0ED3\\0ED4\\0ED5\\0ED6\\0ED7\\0ED8\\0ED9\\0F20\\0F21\\0F22\\0F23\\0F24\\0F25\\0F26\\0F27\\0F28\\0F29\\1040\\1041\\1042\\1043\\1044\\1045\\1046\\1047\\1048\\1049\\1090\\1091\\1092\\1093\\1094\\1095\\1096\\1097\\1098\\1099\\17E0\\17E1\\17E2\\17E3\\17E4\\17E5\\17E6\\17E7\\17E8\\17E9\\1810\\1811\\1812\\1813\\1814\\1815\\1816\\1817\\1818\\1819\\1946\\1947\\1948\\1949\\194A\\194B\\194C\\194D\\194E\\194F\\19D0\\19D1\\19D2\\19D3\\19D4\\19D5\\19D6\\19D7\\19D8\\19D9\\1A80\\1A81\\1A82\\1A83\\1A84\\1A85\\1A86\\1A87\\1A88\\1A89\\1A90\\1A91\\1A92\\1A93\\1A94\\1A95\\1A96\\1A97\\1A98\\1A99\\1B50\\1B51\\1B52\\1B53\\1B54\\1B55\\1B56\\1B57\\1B58\\1B59\\1BB0\\1BB1\\1BB2\\1BB3\\1BB4\\1BB5\\1BB6\\1BB7\\1BB8\\1BB9\\1C40\\1C41\\1C42\\1C43\\1C44\\1C45\\1C46\\1C47\\1C48\\1C49\\1C50\\1C51\\1C52\\1C53\\1C54\\1C55\\1C56\\1C57\\1C58\\1C59\\A620\\A621\\A622\\A623\\A624\\A625\\A626\\A627\\A628\\A629\\A8D0\\A8D1\\A8D2\\A8D3\\A8D4\\A8D5\\A8D6\\A8D7\\A8D8\\A8D9\\A900\\A901\\A902\\A903\\A904\\A905\\A906\\A907\\A908\\A909\\A9D0\\A9D1\\A9D2\\A9D3\\A9D4\\A9D5\\A9D6\\A9D7\\A9D8\\A9D9\\A9F0\\A9F1\\A9F2\\A9F3\\A9F4\\A9F5\\A9F6\\A9F7\\A9F8\\A9F9\\AA50\\AA51\\AA52\\AA53\\AA54\\AA55\\AA56\\AA57\\AA58\\AA59\\ABF0\\ABF1\\ABF2\\ABF3\\ABF4\\ABF5\\ABF6\\ABF7\\ABF8\\ABF9\\FF10\\FF11\\FF12\\FF13\\FF14\\FF15\\FF16\\FF17\\FF18\\FF19\\+0104A0\\+0104A1\\+0104A2\\+0104A3\\+0104A4\\+0104A5\\+0104A6\\+0104A7\\+0104A8\\+0104A9\\+010D30\\+010D31\\+010D32\\+010D33\\+010D34\\+010D35\\+010D36\\+010D37\\+010D38\\+010D39\\+011066\\+011067\\+011068\\+011069\\+01106A\\+01106B\\+01106C\\+01106D\\+01106E\\+01106F\\+0110F0\\+0110F1\\+0110F2\\+0110F3\\+0110F4\\+0110F5\\+0110F6\\+0110F7\\+0110F8\\+0110F9\\+011136\\+011137\\+011138\\+011139\\+01113A\\+01113B\\+01113C\\+01113D\\+01113E\\+01113F\\+0111D0\\+0111D1\\+0111D2\\+0111D3\\+0111D4\\+0111D5\\+0111D6\\+0111D7\\+0111D8\\+0111D9\\+0112F0\\+0112F1\\+0112F2\\+0112F3\\+0112F4\\+0112F5\\+0112F6\\+0112F7\\+0112F8\\+0112F9\\+011450\\+011451\\+011452\\+011453\\+011454\\+011455\\+011456\\+011457\\+011458\\+011459\\+0114D0\\+0114D1\\+0114D2\\+0114D3\\+0114D4\\+0114D5\\+0114D6\\+0114D7\\+0114D8\\+0114D9\\+011650\\+011651\\+011652\\+011653\\+011654\\+011655\\+011656\\+011657\\+011658\\+011659\\+0116C0\\+0116C1\\+0116C2\\+0116C3\\+0116C4\\+0116C5\\+0116C6\\+0116C7\\+0116C8\\+0116C9\\+011730\\+011731\\+011732\\+011733\\+011734\\+011735\\+011736\\+011737\\+011738\\+011739\\+0118E0\\+0118E1\\+0118E2\\+0118E3\\+0118E4\\+0118E5\\+0118E6\\+0118E7\\+0118E8\\+0118E9\\+011950\\+011951\\+011952\\+011953\\+011954\\+011955\\+011956\\+011957\\+011958\\+011959\\+011C50\\+011C51\\+011C52\\+011C53\\+011C54\\+011C55\\+011C56\\+011C57\\+011C58\\+011C59\\+011D50\\+011D51\\+011D52\\+011D53\\+011D54\\+011D55\\+011D56\\+011D57\\+011D58\\+011D59\\+011DA0\\+011DA1\\+011DA2\\+011DA3\\+011DA4\\+011DA5\\+011DA6\\+011DA7\\+011DA8\\+011DA9\\+016A60\\+016A61\\+016A62\\+016A63\\+016A64\\+016A65\\+016A66\\+016A67\\+016A68\\+016A69\\+016AC0\\+016AC1\\+016AC2\\+016AC3\\+016AC4\\+016AC5\\+016AC6\\+016AC7\\+016AC8\\+016AC9\\+016B50\\+016B51\\+016B52\\+016B53\\+016B54\\+016B55\\+016B56\\+016B57\\+016B58\\+016B59\\+01D7CE\\+01D7CF\\+01D7D0\\+01D7D1\\+01D7D2\\+01D7D3\\+01D7D4\\+01D7D5\\+01D7D6\\+01D7D7\\+01D7D8\\+01D7D9\\+01D7DA\\+01D7DB\\+01D7DC\\+01D7DD\\+01D7DE\\+01D7DF\\+01D7E0\\+01D7E1\\+01D7E2\\+01D7E3\\+01D7E4\\+01D7E5\\+01D7E6\\+01D7E7\\+01D7E8\\+01D7E9\\+01D7EA\\+01D7EB\\+01D7EC\\+01D7ED\\+01D7EE\\+01D7EF\\+01D7F0\\+01D7F1\\+01D7F2\\+01D7F3\\+01D7F4\\+01D7F5\\+01D7F6\\+01D7F7\\+01D7F8\\+01D7F9\\+01D7FA\\+01D7FB\\+01D7FC\\+01D7FD\\+01D7FE\\+01D7FF\\+01E140\\+01E141\\+01E142\\+01E143\\+01E144\\+01E145\\+01E146\\+01E147\\+01E148\\+01E149\\+01E2F0\\+01E2F1\\+01E2F2\\+01E2F3\\+01E2F4\\+01E2F5\\+01E2F6\\+01E2F7\\+01E2F8\\+01E2F9\\+01E950\\+01E951\\+01E952\\+01E953\\+01E954\\+01E955\\+01E956\\+01E957\\+01E958\\+01E959\\+01FBF0\\+01FBF1\\+01FBF2\\+01FBF3\\+01FBF4\\+01FBF5\\+01FBF6\\+01FBF7\\+01FBF8\\+01FBF9\\2474\\2475\\2476\\2477\\2478\\2479\\247A\\247B\\247C\\2488\\2489\\248A\\248B\\248C\\248D\\248E\\248F\\2490\\2776\\2777\\2778\\2779\\277A\\277B\\277C\\277D\\277E\\2780\\2781\\2782\\2783\\2784\\2785\\2786\\2787\\2788\\278A\\278B\\278C\\278D\\278E\\278F\\2790\\2791\\2792\\24F5\\24F6\\24F7\\24F8\\24F9\\24FA\\24FB\\24FC\\24FD\\24FF\\24EA\\3007\\2010\\2011\\2012\\2013\\2014\\2015\\2212\\2E3A\\2E3B\\2E17\\2E1A\\2E40\\3030\\30A0\\30FC\\FE31\\FE32\\FE58\\FE63\\FF0D\\058A\\05BE\\1400\\1806\\2043\\2500\\2501\\02D7\\2796\\207B\\208B\\00AF\\2024\\FF0E\\FE52\\3002\\FF61\\00B7\\2219\\22C5\\30FB\\FF65\\25CF\\25CB\\25E6\\25A1\\25A0\\25AA\\25AB\\2591\\2592\\2593\\2588\\2027\\2B24\\26AB\\25C9\\25C6\\25C7\\2981\\2023\\0387\\2E31\\2B1B\\2B1C\\2217\\2731\\204E\\FF0A\\2732\\2733\\066D\\2055\\229B\\0445\\03C7\\00D7\\2715\\2716\\2573\\FF58\\0425\\03A7\\FF38\\FF03\\FE5F\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\202F\\205F\\3000\\2800\\000B\\000C\\001C\\001D\\001E\\001F\\0085\\2053\\223C\\301C\\2016\\2223\\3001\\060C\\2028\\2029\\2044\\2215\\FF0F\\FF3F\\FF08\\2768\\276A\\FE59\\FF09\\2769\\276B\\FE5A\\FF01\\FF02\\FF04\\FF05\\FF06\\FF07\\FF0B\\FF0C\\FF1A\\FF1B\\FF1C\\FF1D\\FF1E\\FF1F\\FF20\\FF21\\FF22\\FF23\\FF24\\FF25\\FF26\\FF27\\FF28\\FF29\\FF2A\\FF2B\\FF2C\\FF2D\\FF2E\\FF2F\\FF30\\FF31\\FF32\\FF33\\FF34\\FF35\\FF36\\FF37\\FF39\\FF3A\\FF3B\\FF3C\\FF3D\\FF3E\\FF40\\FF41\\FF42\\FF43\\FF44\\FF45\\FF46\\FF47\\FF48\\FF49\\FF4A\\FF4B\\FF4C\\FF4D\\FF4E\\FF4F\\FF50\\FF51\\FF52\\FF53\\FF54\\FF55\\FF56\\FF57\\FF59\\FF5A\\FF5B\\FF5C\\FF5D\\FF5E', U&'01234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789123456789123456789123456789123456789123456789123456789000--------------------------------.....\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022\\2022*********xxxxxxxXXX##                        ~~~||,,\\000A\\000A///_(((())))!\"$%&''+,:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWYZ[\\\\]^`abcdefghijklmnopqrstuvwyz{|}~') $je$",
    "CREATE OR REPLACE FUNCTION je_has_ssn(t text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT t IS NOT NULL AND t ~ '[0-9xX*#_?]|[^[:ascii:]]' AND (je_ssn_fold(replace(t, U&'\\00AD', '')) ~ '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))' OR (position(U&'\\00AD' in t) > 0 AND je_ssn_fold(replace(t, U&'\\00AD', '-')) ~ '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))')) $je$",
    "CREATE OR REPLACE FUNCTION je_ssn_scrub(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT regexp_replace(je_ssn_fold(CASE WHEN je_ssn_fold(replace(t, U&'\\00AD', '')) ~ '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))' THEN replace(t, U&'\\00AD', '') ELSE replace(t, U&'\\00AD', '-') END), '((?<![0-9])(?<![0-9][-.])(?<![+])(?:[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*[(\\[]?[0-9]{4}[)\\]]?|[(\\[][0-9]{3}[)\\]][(\\[]?[0-9]{2}[)\\]]?(?:[ \\t\\r\\n]*[-.\\u2022][ \\t\\r\\n]*|[ \\t\\r\\n]+)[(\\[]?[0-9]{4}[)\\]]?|(?<![+][ \\t])(?<![+][0-9][ \\t])(?<![+][0-9]{2}[ \\t])(?<![+][0-9]{3}[ \\t])[(\\[]?[0-9]{3}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{2}[)\\]]?[ \\t\\r\\n]+[(\\[]?[0-9]{4}[)\\]]?)(?![0-9])(?![-.][0-9]))|((?<![0-9A-Za-z_*#\\u2022])(?:[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{4}|[0-9xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[0-9xX*#\\u2022_?nN]{2}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{4}|[xX*#\\u2022_?nN]{3}(?:[ \\t]*[-./_\\u2022][ \\t]*|[ \\t]+)[xX*#\\u2022_?nN]{2}[0-9]{4})(?![0-9A-Za-z_*#\\u2022]))', '[removed]', 'g') $je$",
    "CREATE OR REPLACE FUNCTION je_ssn_answer(answer text, words text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $je$ SELECT answer IS NOT NULL AND answer <> '' AND (je_has_ssn(answer) OR (SELECT f ~ '^[^0-9A-Za-z]{0,3}[0-9]{3}[ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{1,3}[0-9]{2}[ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{1,3}[0-9]{4}[^0-9A-Za-z]{0,3}$' OR f ~ '^[^0-9A-Za-z]{0,3}[xX*#\\u2022_?nN]{3,}[^0-9A-Za-z]{0,3}[0-9]{4}[^0-9A-Za-z]{0,3}$' OR (f ~ '^[^0-9A-Za-z]{0,3}(?:[0-9][ \\t\\r\\n\\-./_:,;~|*+=()\\[\\]\\u2022\\\\''\\\"&@%^!?#<>{}`$]{0,3}){8}[0-9][^0-9A-Za-z]{0,3}$' AND f !~ '^[^0-9A-Za-z]{0,3}[0-9]{5}[-. ][0-9]{4}[^0-9A-Za-z]{0,3}$' AND f !~ '^[^0-9A-Za-z]{0,3}[0-9]{1,3}(?:,[0-9]{3})+\\.[0-9]{2}[^0-9A-Za-z]{0,3}$' AND d !~ '^(000|666)' AND d !~ '^...00' AND d !~ '0000$' AND lower(coalesce(words, '')) !~ '(phone|tel|mobil|m.vil|cel|handy|fax|whats|contact|zip|post|plz|sala|sueldo|gehalt|wage|compensation|income|earnings|bonus|budget|revenue|quota|pay|rate|amount|emp|requisition|req|job|posting|position|vacancy|student|school|member|order|ref|application|badge|staff|personnel|vendor|supplier|customer|client|ticket|confirmation|tracking|npi|linked|git|invoice|transaction|payroll|clock|purchase|part|serial|model|sku|extension)') FROM (SELECT btrim(je_ssn_fold(replace(answer, U&'\\00AD', ''))) AS f, regexp_replace(je_ssn_fold(answer), '[^0-9]', '', 'g') AS d) AS x)) $je$",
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
    ("saved_jobs", "notes", "scrub"),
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
                n += _run(
                    f"UPDATE {table} SET {col} = je_ssn_scrub({col})"  # noqa: S608
                    f" WHERE je_has_ssn({col})"
                )
            # What a scrub could not make clean, and a profile field: blank.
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
                n += _run(
                    f"UPDATE {table} SET {c} = je_ssn_scrub({c})"  # noqa: S608
                    f" WHERE char_length(btrim({c})) > {LONG_TEXT} AND je_has_ssn({c})"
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
