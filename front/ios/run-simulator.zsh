#!/bin/zsh
# Run the app on exactly the requested phone without touching other simulators.
set -euo pipefail
cd "${0:A:h}"
if ! curl -fsS --max-time 4 http://127.0.0.1:18787/api/health | grep -q '"service":"baby-record"'; then
  echo '请先在 apps/baby_record/backend 运行 npm run dev。' >&2
  exit 1
fi
device=$(/usr/bin/python3 - <<'PY'
import json, subprocess, sys
kind='com.apple.CoreSimulator.SimDeviceType.iPhone-14-Pro-Max'
def sim(*args):
    return subprocess.check_output(['xcrun','simctl',*args],text=True)
runtimes=json.loads(sim('list','runtimes','-j'))['runtimes']
available=sorted((r for r in runtimes if r['isAvailable'] and r['identifier'].startswith('com.apple.CoreSimulator.SimRuntime.iOS-')
                  and int(r['version'].split('.')[0])>=17
                  and (not r.get('supportedDeviceTypes') or any(t['identifier']==kind for t in r['supportedDeviceTypes']))),
                 key=lambda r: tuple(map(int,r['version'].split('.'))),reverse=True)
if not available:
    sys.exit('请先用 xcodebuild -downloadPlatform iOS 安装兼容的 iOS 运行时。')
devices=json.loads(sim('list','devices','available','-j'))['devices']
matches=[d for r in available for d in devices.get(r['identifier'],[]) if d.get('deviceTypeIdentifier')==kind]
if matches:
    print(next((d for d in matches if d['state']=='Booted'),matches[0])['udid'])
else:
    print(sim('create','iPhone 14 Pro Max',kind,available[0]['identifier']).strip())
PY
)
echo "iPhone 14 Pro Max · $device"
xcrun simctl bootstatus "$device" -b
xcodebuild -quiet -project BabyRecord.xcodeproj -scheme BabyRecord -configuration Debug \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
xcrun simctl install "$device" "build/Build/Products/Debug-iphonesimulator/宝宝成长记.app"
xcrun simctl launch --terminate-running-process "$device" com.wujianshi.babyrecord
hub="$(xcode-select -p)/../Applications/DeviceHub.app"
if [[ -d "$hub" ]]; then
  open "$hub"
else
  open -a Simulator --args -CurrentDeviceUDID "$device"
fi
