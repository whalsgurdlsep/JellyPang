param(
    [Parameter(Mandatory)][string]$Reference,
    [Parameter(Mandatory)][string]$Candidate
)

$ErrorActionPreference = 'Stop'
$referenceRows = @(Import-Csv -LiteralPath $Reference)
$candidateRows = @(Import-Csv -LiteralPath $Candidate)
if ($referenceRows.Count -eq 0 -or $referenceRows.Count -ne $candidateRows.Count) {
    throw "Replay row counts differ: $($referenceRows.Count) and $($candidateRows.Count)"
}
$invariant = [Globalization.CultureInfo]::InvariantCulture
$largest = 0.0
$largestSample = ''
$sampleCount = 0
for ($index = 0; $index -lt $referenceRows.Count; ++$index) {
    $expected = $referenceRows[$index]
    $actual = $candidateRows[$index]
    foreach ($column in 'kind', 'scenario', 'frame', 'time_us', 'key', 'value') {
        if ($expected.$column -cne $actual.$column) {
            throw "Replay row $($index + 2) disagrees in $column ($($expected.scenario)/$($expected.key)): $($expected.$column) vs $($actual.$column)"
        }
    }
    if ($expected.kind -eq 'sample') {
        ++$sampleCount
        $squared = 0.0
        foreach ($axis in 'x', 'y', 'z') {
            $distance = [double]::Parse($expected.$axis, $invariant) - [double]::Parse($actual.$axis, $invariant)
            if ([double]::IsNaN($distance) -or [double]::IsInfinity($distance)) {
                throw "Nonfinite replay sample $($actual.key)"
            }
            $squared += $distance * $distance
        }
        $difference = [math]::Sqrt($squared)
        if ($difference -gt $largest) {
            $largest = $difference
            $largestSample = "$($expected.scenario)/$($expected.key)"
        }
    } elseif ($expected.x -cne $actual.x -or $expected.y -cne $actual.y -or $expected.z -cne $actual.z) {
        throw "Replay input differs at row $($index + 2) ($($expected.scenario)/$($expected.key))"
    }
}
if (-not ($candidateRows | Where-Object { $_.kind -eq 'check' -and $_.key -eq 'passed' -and $_.value -eq 1 })) {
    throw 'The replay ended before its completion marker'
}
[pscustomobject]@{
    Rows = $referenceRows.Count
    Samples = $sampleCount
    MaximumSampleDifference = $largest
    MaximumDifferenceSample = $largestSample
}
