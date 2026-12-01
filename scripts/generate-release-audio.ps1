# Local Windows speech synthesis only; does not send data to a speech provider.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$taskRoot = Split-Path -Parent $PSScriptRoot
$fixtures = Get-Content -LiteralPath (Join-Path $taskRoot 'evaluations/fixtures/audio-v0.7.json') -Raw | ConvertFrom-Json
$audioDirectory = Join-Path $taskRoot 'tmp/release-audio'
New-Item -ItemType Directory -Path $audioDirectory -Force | Out-Null
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    foreach ($case in $fixtures.cases) {
        for ($index = 0; $index -lt $case.utterances.Count; $index++) {
            $outputFile = Join-Path $audioDirectory ($case.id + '-' + $index + '.wav')
            $synth.SetOutputToWaveFile($outputFile, $format)
            $synth.Speak($case.utterances[$index])
            $synth.SetOutputToNull()
        }
    }
} finally { $synth.Dispose() }
Write-Output ('Generated synthetic WAV inputs for ' + $fixtures.cases.Count + ' cases.')
