"""Job bots (spec 046): the app's own job hunting, no AI.

- ``engine``   one run: sources in order → the brain → findings and drops
- ``sources``  company feeds and job APIs, one module each
- ``feeds``    which companies' job lists to read (found in the user's jobs)
- ``work``     board searches handed to Job Catcher as work orders (046 C)
- ``health``   whether each site can be read right now
- ``schedule`` when a bot runs by itself (pure)
- ``config``   limits, sources and pay made safe (pure)
- ``service``  the user's actions (bots, runs, drops, companies)
- ``rules``    a bot's own rules and a type's level words, one tap at a time
- ``learn``    rules offered after repeated skips (pure, no AI)
- ``title_learning`` keeps and applies order a bot's titles and nudge
  scores; shared anonymous title links (pure, no AI; 049 G)
"""
