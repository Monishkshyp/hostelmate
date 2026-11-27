#!/usr/bin/env bash
# End-to-end smoke test against a real running server and on-disk database (run after `npm run db:seed`).
set -u
cd "$(dirname "$0")/.."
B=http://localhost:3111; J='-H Content-Type:application/json'
c(){ local jar=$1; shift; curl -s -c /tmp/$jar.jar -b /tmp/$jar.jar $J "$@"; }
js(){ python3 -c "import sys,json,re;d=json.load(sys.stdin);$1"; }
mail(){ curl -s "$B/api/dev/mailbox?email=$1" | js "print(re.search(r'$2',d[0]['body']).group(1))"; }
reg(){ c $1 -X POST $B/api/auth/otp/request -d "{\"email\":\"$2\"}" >/dev/null; code=$(mail $2 'code is (\d{6})'); c $1 -X POST $B/api/auth/otp/verify -d "{\"email\":\"$2\",\"code\":\"$code\"}" >/dev/null; c $1 -X POST $B/api/auth/password -d '{"password":"smoke test pass 1"}' >/dev/null; }
start(){ PORT=3111 npx tsx apps/api/src/server.ts > /tmp/$1.log 2>&1 & SRV=$!; sleep 4; }
stop(){ pkill -P $SRV 2>/dev/null; kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; sleep 1; }
M=alex@example.com
KEY=$(python3 -c "import json;print(json.load(open('.local/kiosk-keys.json'))['anna-gate-1'])"); G="-H x-kiosk-key:$KEY"
start s1
reg stu $M; reg gd anna.security@example.com
c gd -X POST $B/api/security/start-duty >/dev/null
(timeout 7 curl -s -N -b /tmp/gd.jar $B/api/stream > /tmp/sse.out &); sleep 1
CODE=$(c stu -X POST $B/api/student/enrolment-code -d '{}' | js "print(d['code'])")
SID=$(c gd -X POST $B/api/security/enrolment/redeem -d "{\"code\":\"$CODE\"}" | js "print(d['sessionId'])")
echo "authorise: $(c gd -X POST $B/api/security/enrolment/$SID/authorise -d '{}')"
PIN=$(mail $M 'PIN is (\d{6})')
T=$(curl -s $J $G -X POST $B/api/gate/identify -d "{\"pin\":\"$PIN\"}" | js "print(d['ticket'])")
echo "setup: $(curl -s $J $G -X POST $B/api/gate/setup/complete -d "{\"ticket\":\"$T\"}")"
T=$(curl -s $J $G -X POST $B/api/gate/identify -d "{\"pin\":\"$PIN\"}" | js "print(d['ticket'])")
echo "departure: $(curl -s $J $G -X POST $B/api/gate/action -d "{\"ticket\":\"$T\",\"action\":\"OUT_COLLEGE\",\"clientEventId\":\"smoke_event_0001\"}" | js "print(d['duplicate'], d['event']['action'], d['event']['verificationMethod'])")"
echo "retry:     $(curl -s $J $G -X POST $B/api/gate/action -d "{\"ticket\":\"$T\",\"action\":\"OUT_COLLEGE\",\"clientEventId\":\"smoke_event_0001\"}" | js "print('duplicate =',d['duplicate'])")"
sleep 6
echo "SSE messages pushed to the guard phone:"; grep '^data:' /tmp/sse.out | sort | uniq -c
stop
echo "--- restarted server; data must persist ---"
start s2
c gd -X POST $B/api/auth/login -d '{"email":"anna.security@example.com","password":"smoke test pass 1"}'; echo
c gd $B/api/security/dashboard | js "print('roster:',[(r['name'],r['presence'],r['gateSetup']) for r in d['roster']]);print('events:',[(e['studentName'],e['action'],e['verificationMethod']) for e in d['events']])"
c stu -X POST $B/api/auth/login -d "{\"email\":\"$M\",\"password\":\"smoke test pass 1\"}" >/dev/null
c stu $B/api/student/dashboard | js "print('student sees:',d['presence']['presence'],d['gateSetup'],len(d['events']),'event(s)')"
stop
