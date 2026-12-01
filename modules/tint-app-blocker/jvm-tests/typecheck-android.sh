#!/bin/bash
# Type-checks ALL the Android Kotlin (the blocking service, the receivers, the module) against the real Android API,
# the way the GitHub build's compile step would, without Gradle. It catches wrong names, wrong types and missing pieces.
# What it cannot catch: how the real androidx / Expo libraries differ from the small stand-ins in stubs/, and anything in
# the XML layouts that only Android's resource tool notices (this script only checks they are well-formed and that every
# id the code uses exists).
#
# Needs: kotlinc, python3, and the Android API jar (download once, ~130 MB):
#   https://repo1.maven.org/maven2/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar
# Usage: typecheck-android.sh /path/to/kotlinc /path/to/android-all.jar
set -e
KOTLINC="${1:-kotlinc}"; ANDROID="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
MOD="$HERE/.."
SRC="$MOD/android/src/main/java/expo/modules/tintappblocker"
RES="$MOD/android/src/main/res"
TMP="$(mktemp -d)"
python3 - "$RES" "$TMP/R.kt" <<'PY'
import sys, re, glob, os
res, out = sys.argv[1], sys.argv[2]
ids = set(); layouts = set(); drawables = set()
for f in glob.glob(res + '/layout/*.xml'):
    layouts.add(os.path.basename(f)[:-4])
    import xml.dom.minidom as md
    md.parse(f)                                   # must be well-formed
    ids.update(re.findall(r'@\+id/(\w+)', open(f).read()))
for f in glob.glob(res + '/drawable*/*.xml') + glob.glob(res + '/drawable*/*.png'):
    drawables.add(os.path.splitext(os.path.basename(f))[0])
body = lambda names: ''.join(f'    const val {n} = {i + 1}\n' for i, n in enumerate(sorted(names)))
open(out, 'w').write('package expo.modules.tintappblocker\n\nobject R {\n  object id {\n' + body(ids) + '  }\n  object layout {\n' + body(layouts) + '  }\n  object drawable {\n' + body(drawables) + '  }\n}\n')
PY
"$KOTLINC" -nowarn -cp "$ANDROID" "$SRC"/*.kt "$TMP/R.kt" "$HERE/stubs/NotificationCompatStub.kt" "$HERE/stubs/ExpoModulesStub.kt" -d "$TMP/out"
echo "TYPE CHECK OK ($(ls "$TMP/out/expo/modules/tintappblocker" | grep -c class) classes)"
