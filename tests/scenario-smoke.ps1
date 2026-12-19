$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false

$baseApp = "http://localhost:4001/api"
$baseExam = "http://localhost:4002/api"
$baseEval = "http://localhost:4003/api"
$appId = "84627ba3-fd28-4c58-b5cb-9e1b569640ae"
$tag = [guid]::NewGuid().ToString("N").Substring(0,10)

$passed = 0
$failed = 0

function Check($name, $condition) {
    if ($condition) {
        Write-Host "PASS: $name" -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host "FAIL: $name" -ForegroundColor Red
        $script:failed++
    }
}

function Wait-ScoringJob($jobId) {
    for ($i = 0; $i -lt 30; $i++) {
        $job = Invoke-RestMethod -Uri "$baseEval/scoring-jobs/$jobId"
        if ($job.status -eq "SCORED") {
            return $job
        }
        Start-Sleep -Seconds 1
    }
    throw "Scoring job did not finish: $jobId"
}

try {
    Write-Host "`nSCENARIO 1 - PAYMENT IDEMPOTENCY" -ForegroundColor Cyan

    $key = "AUTO-PAY-$tag"
    $body = @{ applicationId=$appId; idempotencyKey=$key } | ConvertTo-Json

    $p1 = Invoke-RestMethod -Method Post -Uri "$baseApp/payments/initiate" -ContentType "application/json" -Body $body
    $p2 = Invoke-RestMethod -Method Post -Uri "$baseApp/payments/initiate" -ContentType "application/json" -Body $body

    Check "Repeated payment returns same payment" ($p1.payment.id -eq $p2.payment.id)

    $callback = @{
        idempotencyKey=$key
        gatewayTransactionId="AUTO-GW-$tag"
        status="SUCCESS"
    } | ConvertTo-Json

    $c1 = Invoke-RestMethod -Method Post -Uri "$baseApp/payments/callback" -ContentType "application/json" -Body $callback
    $c2 = Invoke-RestMethod -Method Post -Uri "$baseApp/payments/callback" -ContentType "application/json" -Body $callback

    Check "Payment callback succeeds" ($c1.payment.status -eq "SUCCESS")
    Check "Duplicate callback is idempotent" ($c1.payment.id -eq $c2.payment.id)

    Write-Host "`nSCENARIO 2 - ACCESSIBLE SEAT ALLOCATION" -ForegroundColor Cyan

    $district = "AUTO-DIST-$tag"
    $shift = "AUTO-SHIFT-$tag"
    $centre = "AUTO-CENTRE-$tag"

    $regularBody = @{
        name="Auto Regular $tag"
        dob="2000-01-01"
        email="regular-$tag@example.com"
        mobile="9000000001"
        districts=@($district, $district, $district)
        accessibility=$false
    } | ConvertTo-Json -Depth 5

    $accessibleBody = @{
        name="Auto Accessible $tag"
        dob="2000-01-01"
        email="accessible-$tag@example.com"
        mobile="9000000002"
        districts=@($district, $district, $district)
        accessibility=$true
    } | ConvertTo-Json -Depth 5

    $regular = Invoke-RestMethod -Method Post -Uri "$baseApp/applications" -ContentType "application/json" -Body $regularBody
    $accessible = Invoke-RestMethod -Method Post -Uri "$baseApp/applications" -ContentType "application/json" -Body $accessibleBody

    $regularId = $regular.applicationId
    $accessibleId = $accessible.applicationId

    if (!$regularId -or !$accessibleId) {
        throw "Application submission did not return application IDs."
    }

    docker exec parikshahub-postgres psql -U pariksha -d parikshahub -c "INSERT INTO examination_centres (centre_name,district,shift_id,capacity,accessibility_capacity) VALUES ('$centre','$district','$shift',2,1);"

    $recordsReady = $false
    for ($i = 0; $i -lt 20; $i++) {
        $count = docker exec parikshahub-postgres psql -U pariksha -d parikshahub -tAc "SELECT COUNT(*) FROM examination_records WHERE application_id IN ('$regularId','$accessibleId');"
        if ([int]("$count".Trim()) -eq 2) {
            $recordsReady = $true
            break
        }
        Start-Sleep -Seconds 1
    }

    if (!$recordsReady) {
        throw "Application events did not reach Examination Service."
    }

    $allocationBody = @{ shiftId=$shift } | ConvertTo-Json
    $allocation1 = Invoke-RestMethod -Method Post -Uri "$baseExam/allocations/run" -ContentType "application/json" -Body $allocationBody
    $allocation2 = Invoke-RestMethod -Method Post -Uri "$baseExam/allocations/run" -ContentType "application/json" -Body $allocationBody

    Check "Both candidates allocated" ($allocation1.allocatedCount -eq 2)
    Check "Repeated allocation creates no new seats" ($allocation2.allocatedCount -eq 0)

    $allocationCheck = docker exec parikshahub-postgres psql -U pariksha -d parikshahub -tAc "SELECT COUNT(*) || ':' || COUNT(DISTINCT application_id) || ':' || COUNT(*) FILTER (WHERE accessibility_required=true) FROM candidate_allocations WHERE shift_id='$shift';"
    Check "Unique candidates and reserved accessible seat" ($allocationCheck.Trim() -eq "2:2:1")

    Write-Host "`nSCENARIO 4 - ADMIT CARD CRASH RECOVERY" -ForegroundColor Cyan

    docker exec parikshahub-postgres psql -U pariksha -d parikshahub -c "INSERT INTO admit_card_jobs (application_id) SELECT application_id FROM candidate_allocations WHERE shift_id='$shift' ON CONFLICT (application_id) DO NOTHING;" | Out-Null

    $workerPath = (Resolve-Path ".\services\examination-service\src\admitCardWorker.js").Path
    $nodePath = (Get-Command node).Source

    $env:CRASH_AFTER_CLAIM = "1"
    & $nodePath $workerPath
    $crashExit = $LASTEXITCODE
    Remove-Item Env:CRASH_AFTER_CLAIM -ErrorAction SilentlyContinue

    Check "Worker deliberately crashed after claiming a job" ($crashExit -eq 99)

    Start-Sleep -Seconds 6

    $workerProcess = Start-Process -FilePath $nodePath -ArgumentList "`"$workerPath`"" -WorkingDirectory (Get-Location).Path -Wait -PassThru -NoNewWindow
    $workerExit = $workerProcess.ExitCode

    $cardCheck = docker exec parikshahub-postgres psql -U pariksha -d parikshahub -tAc "SELECT COUNT(*) FILTER (WHERE j.status='COMPLETED') || ':' || COUNT(c.id) || ':' || COUNT(DISTINCT c.application_id) FROM admit_card_jobs j LEFT JOIN admit_cards c ON c.application_id=j.application_id JOIN candidate_allocations a ON a.application_id=j.application_id WHERE a.shift_id='$shift';"

    Check "Worker restarted successfully" ($workerExit -eq 0)
    Check "Both jobs completed with unique cards" ($cardCheck.Trim() -eq "2:2:2")

    Write-Host "`nSCENARIO 7 - HUB UPLOAD RESUME AND DUPLICATES" -ForegroundColor Cyan

    $batch = @{
        hubId="AUTO-HUB-$tag"
        batchId="AUTO-BATCH-$tag"
        expectedChunks=2
    } | ConvertTo-Json

    $b1 = Invoke-RestMethod -Method Post -Uri "$baseExam/hub-uploads/start" -ContentType "application/json" -Body $batch
    $b2 = Invoke-RestMethod -Method Post -Uri "$baseExam/hub-uploads/start" -ContentType "application/json" -Body $batch

    Check "Duplicate batch reuses same batch" ($b1.batch.id -eq $b2.batch.id -and $b2.duplicateSubmission)

    $chunk1 = @{ chunkNumber=1; data="AUTO-CHUNK-ONE-$tag" } | ConvertTo-Json
    $chunk2 = @{ chunkNumber=2; data="AUTO-CHUNK-TWO-$tag" } | ConvertTo-Json

    $r1 = Invoke-RestMethod -Method Post -Uri "$baseExam/hub-uploads/$($b1.batch.id)/chunks" -ContentType "application/json" -Body $chunk1
    $r1dup = Invoke-RestMethod -Method Post -Uri "$baseExam/hub-uploads/$($b1.batch.id)/chunks" -ContentType "application/json" -Body $chunk1

    Check "Duplicate chunk is not counted twice" ($r1.receivedChunks -eq 1 -and $r1dup.receivedChunks -eq 1)

    $r2 = Invoke-RestMethod -Method Post -Uri "$baseExam/hub-uploads/$($b1.batch.id)/chunks" -ContentType "application/json" -Body $chunk2

    Check "Resumed upload completes" ($r2.status -eq "COMPLETED" -and $r2.receivedChunks -eq 2)

    Write-Host "`nSCENARIO 10 - SCORING AND ANSWER-KEY REVISION" -ForegroundColor Cyan

    $key1 = "AUTO-KEY1-$tag"
    $key2 = "AUTO-KEY2-$tag"
    $norm = "AUTO-NORM-$tag"
    $scoreShift = "AUTO-SCORE-SHIFT-$tag"

    $answerKey1 = @{
        version=$key1
        questions=@{ q1="A"; q2="B"; q3="C"; q4="D" }
    } | ConvertTo-Json -Depth 5

    $answerKey2 = @{
        version=$key2
        questions=@{ q1="A"; q2="B"; q3="X"; q4="D" }
    } | ConvertTo-Json -Depth 5

    Invoke-RestMethod -Method Post -Uri "$baseEval/answer-keys" -ContentType "application/json" -Body $answerKey1 | Out-Null
    Invoke-RestMethod -Method Post -Uri "$baseEval/answer-keys" -ContentType "application/json" -Body $answerKey2 | Out-Null

    $normalisation = @{
        version=$norm
        shiftId=$scoreShift
        shiftMean=2
        shiftStdDev=1
        overallMean=3
        overallStdDev=2
    } | ConvertTo-Json

    Invoke-RestMethod -Method Post -Uri "$baseEval/normalisation-configs" -ContentType "application/json" -Body $normalisation | Out-Null

    $scoreRequest = @{
        requestId="AUTO-SCORE-$tag"
        candidateId="AUTO-CANDIDATE-$tag"
        answerKeyVersion=$key1
        answers=@{ q1="A"; q2="B"; q3="X"; q4="D" }
        shiftId=$scoreShift
        normalisationVersion=$norm
    } | ConvertTo-Json -Depth 5

    $scoreResponse = Invoke-RestMethod -Method Post -Uri "$baseEval/scoring-jobs" -ContentType "application/json" -Body $scoreRequest
    $originalId = $scoreResponse.jobId
    $original = Wait-ScoringJob $originalId

    $revisionBody = @{
        requestId="AUTO-REVISION-$tag"
        answerKeyVersion=$key2
        reason="Automated assessment revision test"
    } | ConvertTo-Json

    $revision = Invoke-RestMethod -Method Post -Uri "$baseEval/scoring-jobs/$originalId/revisions" -ContentType "application/json" -Body $revisionBody

    $revisionId = $revision.revision.id
    if (!$revisionId) { throw "Revision response did not contain a revision job ID." }

    $revised = Wait-ScoringJob $revisionId
    $originalAfter = Wait-ScoringJob $originalId

    Check "Original scoring job completed" ($originalAfter.job.status -eq "SCORED" -or $originalAfter.status -eq "SCORED")
    Check "Revision scoring job completed" ($revised.job.status -eq "SCORED" -or $revised.status -eq "SCORED")

    $audit = Invoke-RestMethod -Uri "$baseEval/scoring-jobs/$revisionId/audit"
    Check "Revision has audit information" ($null -ne $audit -and $audit -ne "")

    Write-Host "`nAUTOMATED TEST SUMMARY" -ForegroundColor Cyan
    Write-Host "Passed: $passed" -ForegroundColor Green
    Write-Host "Failed: $failed" -ForegroundColor Red

    if ($failed -gt 0) { exit 1 }
    exit 0
}
catch {
    Remove-Item Env:CRASH_AFTER_CLAIM -ErrorAction SilentlyContinue
    Write-Host "`nTEST RUN STOPPED: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Passed before stop: $passed"
    Write-Host "Failed: $failed"
    exit 1
}







