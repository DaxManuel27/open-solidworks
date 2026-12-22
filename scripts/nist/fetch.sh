#!/bin/sh
# Fetch the NIST MBE PMI test case STEP files (public domain, US Government
# work) used by the PMI import test:
#   OPENFORGE_NIST_DIR=.tools/nist cargo test -p of-model --test pmi nist
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
dir=${1:-$root/.tools/nist}
mkdir -p "$dir"
zip="$dir/nist-pmi-step-files.zip"
[ -f "$zip" ] || curl -fL -o "$zip" "https://www.nist.gov/document/nist-pmi-step-files"
unzip -o -j "$zip" 'NIST-PMI-STEP-Files/nist_*_ap242-e*.stp' -x '*-tg.stp' -d "$dir" >/dev/null
# The cases the test reads by default.
cd "$dir"
shasum -a 256 -c <<'SUMS'
85a5752da05f53c456ca3a9e038c90358e1d5a3141d1f0d6e5f0970f2356e821  nist_ctc_01_asme1_ap242-e1.stp
99a0a2079ddeb64d05c2432cbe931fa17c89da60d8b0bcb0b11bd0ed94fa2e68  nist_ctc_02_asme1_ap242-e2.stp
196b665776e759282f80fc8fb27d7bceb995df77cf78b7ce48347535a4d6cb5f  nist_ctc_03_asme1_ap242-e2.stp
SUMS
echo "NIST STEP files in $dir"
