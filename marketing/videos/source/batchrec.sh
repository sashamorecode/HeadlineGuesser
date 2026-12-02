#!/bin/bash
cd /tmp/claude-0/vid
(cd /home/user/HeadlineGuesser/site && python3 -m http.server 8765 >/dev/null 2>&1 &) ; sleep 1.5
F='"9d4d7e3d6d92","8689af510f38","de48242f13de","b00672d5228a"'
run(){ node rec4.js $1 "[{\"target\":\"$2\",\"think\":2200}]" "[\"$3\",$F]" 0 > $1.log 2>&1 && (cd $1 && ffmpeg -loglevel error -y -f concat -safe 0 -i list.txt -vf "fps=30,crop=880:1340:0:0,format=yuv420p" -c:v libx264 -crf 16 -preset fast raw.mp4); echo "$1 done"; }
run a1 1925-04-01 c445f9b95784 & run a2 1962-06-01 f3a57405f7bc & run a3 2018-11-15 b9c3c6e51793 & wait
run a4 2017-06-10 8ad39208ccff & run a5 2018-07-01 10a06caac57e & run a6 2012-05-01 ecc91131ff54 & wait
run a7 2010-06-01 b3e282b157b2 & run a8 2019-03-01 70e3ccde30e0 & run a9 1925-06-01 352e815d581c & wait
run a10 2011-05-01 4af66530d60a; wait
echo ALL DONE
