import { Router } from 'express';
import { randomUUID } from 'crypto';
import { pool } from '../db/pool';
import { publishEvent } from '../messaging/rabbitmq';

const router = Router();

router.post('/answer-keys', async (req, res) => {
  try {
    const { version, questions } = req.body;

    if (!version || !questions || typeof questions !== 'object') {
      return res.status(400).json({
        message: 'Answer-key version and questions are required.',
      });
    }

    const result = await pool.query(
      `INSERT INTO answer_keys (version, questions)
       VALUES ($1, $2)
       ON CONFLICT (version) DO NOTHING
       RETURNING id, version`,
      [version, JSON.stringify(questions)]
    );

    if (result.rowCount === 0) {
      return res.status(409).json({
        message: 'This answer-key version already exists.',
      });
    }

    return res.status(201).json({
      message: 'Answer key saved successfully.',
      answerKey: result.rows[0],
    });
  } catch (error) {
    console.error('Answer-key creation failed:', error);
    return res.status(500).json({
      message: 'Unable to save answer key.',
    });
  }
});

router.post('/normalisation-configs', async (req, res) => {
  try {
    const {
      version,
      shiftId,
      shiftMean,
      shiftStdDev,
      overallMean,
      overallStdDev,
    } = req.body;

    const values = [shiftMean, shiftStdDev, overallMean, overallStdDev];

    if (
      !version ||
      !shiftId ||
      values.some(value => value === undefined || value === null || !Number.isFinite(Number(value))) ||
      Number(shiftStdDev) <= 0 ||
      Number(overallStdDev) <= 0
    ) {
      return res.status(400).json({
        message: 'Provide version, shift ID, valid statistics and positive standard deviations.',
      });
    }

    const result = await pool.query(
      `INSERT INTO normalisation_configs
       (version, shift_id, shift_mean, shift_std_dev, overall_mean, overall_std_dev)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (version, shift_id) DO NOTHING
       RETURNING *`,
      [
        version,
        shiftId,
        shiftMean,
        shiftStdDev,
        overallMean,
        overallStdDev,
      ]
    );

    if (result.rowCount === 0) {
      return res.status(409).json({
        message: 'A configuration already exists for this version and shift.',
      });
    }

    return res.status(201).json({
      message: 'Normalisation configuration saved.',
      config: result.rows[0],
    });
  } catch (error) {
    console.error('Normalisation configuration creation failed:', error);
    return res.status(500).json({
      message: 'Unable to save normalisation configuration.',
    });
  }
});

router.get('/normalisation-configs', async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT version, shift_id, shift_mean, shift_std_dev,
              overall_mean, overall_std_dev, created_at
       FROM normalisation_configs
       ORDER BY version, shift_id`
    );

    return res.json({ configs: result.rows });
  } catch (error) {
    console.error('Normalisation configuration lookup failed:', error);
    return res.status(500).json({
      message: 'Unable to retrieve normalisation configurations.',
    });
  }
});
router.post('/scoring-jobs', async (req, res) => {
  try {
    const {
      requestId,
      candidateId,
      answerKeyVersion,
      answers,
      shiftId,
      normalisationVersion,
    } = req.body;

    if (
      !requestId ||
      !candidateId ||
      !answerKeyVersion ||
      !shiftId ||
      !normalisationVersion ||
      !answers ||
      typeof answers !== 'object' ||
      Array.isArray(answers)
    ) {
      return res.status(400).json({
        message: 'Request ID, candidate ID, answer-key version, shift, normalisation version and answers are required.',
      });
    }

    const key = await pool.query(
      'SELECT version FROM answer_keys WHERE version = $1',
      [answerKeyVersion]
    );

    if (key.rowCount === 0) {
      return res.status(404).json({
        message: 'Answer-key version not found.',
      });
    }

    const config = await pool.query(
      `SELECT version, shift_id
       FROM normalisation_configs
       WHERE version = $1 AND shift_id = $2`,
      [normalisationVersion, shiftId]
    );

    if (config.rowCount === 0) {
      return res.status(404).json({
        message: 'Normalisation configuration not found for this shift and version.',
      });
    }

    const jobId = randomUUID();

    const result = await pool.query(
      `INSERT INTO scoring_jobs
       (id, request_id, candidate_id, answer_key_version, answers,
        status, shift_id, normalisation_version)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7)
       ON CONFLICT (request_id) DO NOTHING
       RETURNING *`,
      [
        jobId,
        requestId,
        candidateId,
        answerKeyVersion,
        JSON.stringify(answers),
        shiftId,
        normalisationVersion,
      ]
    );

    let job;

    if (result.rowCount === 0) {
      const existing = await pool.query(
        'SELECT * FROM scoring_jobs WHERE request_id = $1',
        [requestId]
      );

      job = existing.rows[0];

      if (
        job.candidate_id !== candidateId ||
        job.answer_key_version !== answerKeyVersion ||
        job.shift_id !== shiftId ||
        job.normalisation_version !== normalisationVersion ||
        JSON.stringify(job.answers) !== JSON.stringify(answers)
      ) {
        return res.status(409).json({
          message: 'Request ID already exists with different scoring details.',
        });
      }
    } else {
      job = result.rows[0];
    }

    if (job.status === 'PENDING') {
      const event = {
        eventId: randomUUID(),
        eventType: 'SCORING_REQUESTED',
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        data: {
          jobId: job.id,
          candidateId: job.candidate_id,
          answerKeyVersion: job.answer_key_version,
          shiftId: job.shift_id,
          normalisationVersion: job.normalisation_version,
          answers: job.answers,
        },
      };

      await publishEvent('scoring.requested', event);
    }

    return res.status(202).json({
      message: 'Scoring job accepted.',
      jobId: job.id,
      status: job.status,
      shiftId: job.shift_id,
      normalisationVersion: job.normalisation_version,
    });
  } catch (error: any) {
    console.error('Scoring job creation failed:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        message: 'Duplicate scoring request.',
      });
    }

    return res.status(500).json({
      message: 'Unable to create scoring job.',
    });
  }
});

router.get('/scoring-jobs/:id', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, candidate_id, answer_key_version, status, score, created_at FROM scoring_jobs WHERE id = $1',
      [req.params.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: 'Scoring job not found.',
      });
    }

    return res.json(result.rows[0]);
  } catch (error) {
    console.error('Scoring job lookup failed:', error);
    return res.status(500).json({
      message: 'Unable to retrieve scoring job.',
    });
  }
});

// Retrieve the complete scoring audit for a job.
router.get('/scoring-jobs/:id/audit', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         scoring_job_id,
         candidate_id,
         answer_key_version,
         score,
         correct,
         wrong,
         unanswered,
         scoring_version,
         normalisation_version,
         scored_at
       FROM scoring_audit
       WHERE scoring_job_id = $1
       ORDER BY scored_at ASC`,
      [req.params.id]
    );

    return res.json({
      scoringJobId: req.params.id,
      auditRecords: result.rows,
    });
  } catch (error) {
    console.error('Scoring audit lookup failed:', error);
    return res.status(500).json({
      message: 'Unable to retrieve scoring audit.',
    });
  }
});


// Create a separate scoring job for an answer-key revision.
router.post('/scoring-jobs/:id/revisions', async (req, res) => {
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    const originalJobId = req.params.id;
    const { requestId, answerKeyVersion, reason } = req.body;

    if (
      !requestId ||
      !answerKeyVersion ||
      !reason ||
      !String(reason).trim()
    ) {
      return res.status(400).json({
        message: 'Request ID, answer-key version and revision reason are required.',
      });
    }

    await client.query('BEGIN');
    transactionOpen = true;

    const originalResult = await client.query(
      'SELECT * FROM scoring_jobs WHERE id = $1 FOR UPDATE',
      [originalJobId]
    );

    if (originalResult.rowCount === 0) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(404).json({
        message: 'Original scoring job not found.',
      });
    }

    const original = originalResult.rows[0];

    if (original.status !== 'SCORED') {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({
        message: 'Only a completed scoring job can be revised.',
      });
    }

    const keyResult = await client.query(
      'SELECT version FROM answer_keys WHERE version = $1',
      [answerKeyVersion]
    );

    if (keyResult.rowCount === 0) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(404).json({
        message: 'Answer-key version not found.',
      });
    }

    const duplicate = await client.query(
      'SELECT id FROM scoring_jobs WHERE request_id = $1',
      [requestId]
    );

    if ((duplicate.rowCount ?? 0) > 0) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({
        message: 'This request ID already exists.',
      });
    }

    const revisionResult = await client.query(
      `SELECT COALESCE(MAX(revision_number), 1) AS latest
       FROM scoring_jobs
       WHERE id = $1 OR revision_of_job_id = $1`,
      [originalJobId]
    );

    const revisionNumber = Number(revisionResult.rows[0].latest) + 1;
    const revisionJobId = randomUUID();

    const inserted = await client.query(
      `INSERT INTO scoring_jobs
       (id, request_id, candidate_id, answer_key_version, answers,
        status, revision_of_job_id, revision_number, revision_reason,
        shift_id, normalisation_version)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7, $8, $9, $10)
       RETURNING id, request_id, candidate_id, answer_key_version,
                 status, revision_of_job_id, revision_number, revision_reason,
                 shift_id, normalisation_version`,
      [
        revisionJobId,
        requestId,
        original.candidate_id,
        answerKeyVersion,
        JSON.stringify(original.answers),
        originalJobId,
        revisionNumber,
        String(reason).trim(),
        original.shift_id,
        original.normalisation_version,
      ]
    );

    await client.query('COMMIT');
    transactionOpen = false;

    const revision = inserted.rows[0];

    const event = {
      eventId: randomUUID(),
      eventType: 'SCORING_REQUESTED',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      data: {
        jobId: revision.id,
        candidateId: revision.candidate_id,
        answerKeyVersion: revision.answer_key_version,
        answers: original.answers,
      },
    };

    await publishEvent('scoring.requested', event);

    return res.status(202).json({
      message: 'Scoring revision accepted.',
      revision,
    });
  } catch (error: any) {
    if (transactionOpen) {
      await client.query('ROLLBACK').catch(() => {});
    }

    console.error('Scoring revision creation failed:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        message: 'Duplicate scoring request.',
      });
    }

    return res.status(500).json({
      message: 'Unable to create scoring revision.',
    });
  } finally {
    client.release();
  }
});

export default router;




