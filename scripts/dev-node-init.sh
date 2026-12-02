#!/bin/sh
# dev compose 의 node-init 서비스가 root 로 한 번 돌며 admin·widget 컨테이너(호스트 사용자로 도는, #451)가 쓸 곳의 소유를 맞춘다.
#  - 이름 있는 node_modules 볼륨: 처음 만들 때 root 소유라 npm install 이 EACCES 로 죽는다. 예전에 root 로 채운 볼륨도 고친다.
#  - 호스트의 admin/node_modules·widget/node_modules 마운트 자리와 예전 root 컨테이너가 남긴 dist·package-lock.json 등.
# 이미 맞으면 아무것도 바꾸지 않는다. OWNER 는 "uid:gid" (scripts/compose-project.sh 가 UID·GID 를 내보낸다).
set -eu
owner="${OWNER:?OWNER=uid:gid 필요}"
uid="${owner%%:*}"
for app in admin widget; do
  vol="/app/$app/node_modules"
  [ "$(stat -c %u "$vol")" = "$uid" ] || chown -R "$owner" "$vol"
  host="/host/$app"
  [ ! -d "$host/node_modules" ] || chown "$owner" "$host/node_modules"
  find "$host" -name node_modules -prune -o -user 0 -exec chown "$owner" {} +
done
