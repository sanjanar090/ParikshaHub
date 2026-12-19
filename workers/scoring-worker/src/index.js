const amqp = require('amqplib');
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const EXCHANGE = 'pariksha.events';
const QUEUE = 'scoring-jobs';
const DLQ = 'scoring-jobs.dlq';
const ROUTING_KEY = 'scoring.requested';
const MAX_RETRIES = 3;
const SCORING_VERSION = 'scoring-v1';

function calculateScore(answers, questions) {
  let score = 0;
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;

  for (const [questionId, question] of Object.entries(questions)) {
    if (question.dropped) {
      score += 1;
      continue;
    }

    const submitted = answers[questionId];

    if (
      submitted === undefined ||
      submitted === null ||
      submitted === ''
    ) {
      unanswered++;
      continue;
    }

    const acceptedAnswers = Array.isArray(question.correctAnswers)
      ? question.correctAnswers
      : [question.correctAnswer];

    if (acceptedAnswers.includes(submitted)) {
      score++;
      correct++;
    } else {
      score -= 0.25;
      wrong++;
    }
  }

  return {
    score: Number(score.toFixed(2)),
    correct,
    wrong,
    unanswered,
  };
}

function calculateNormalisedScore(rawScore, config) {
  const shiftMean = Number(config.shift_mean);
  const shiftStdDev = Number(config.shift_std_dev);
  const overallMean = Number(config.overall_mean);
  const overallStdDev = Number(config.overall_std_dev);

  if (
    !Number.isFinite(shiftMean) ||
    !Number.isFinite(shiftStdDev) ||
    !Number.isFinite(overallMean) ||
    !Number.isFinite(overallStdDev) ||
    shiftStdDev <= 0 ||
    overallStdDev <= 0
  ) {
    throw new Error('Invalid normalisation configuration.');
  }

  const result =
    ((rawScore - shiftMean) / shiftStdDev) *
      overallStdDev +
    overallMean;

  return Number(result.toFixed(2));
}

async function processScoringJob(data) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT
         id,
         candidate_id,
         answer_key_version,
         answers,
         status,
         score,
         normalised_score,
         shift_id,
         normalisation_version
       FROM scoring_jobs
       WHERE id = $1
       FOR UPDATE`,
      [data.jobId]
    );

    if (result.rowCount === 0) {
      throw new Error(`Scoring job not found: ${data.jobId}`);
    }

    const job = result.rows[0];

    if (!job.shift_id || !job.normalisation_version) {
      throw new Error('Scoring job is missing shift or normalisation version.');
    }

    if (job.status === 'SCORED') {
      const audit = await client.query(
        `SELECT id
         FROM scoring_audit
         WHERE scoring_job_id = $1
           AND answer_key_version = $2
           AND scoring_version = $3
           AND normalisation_version = $4`,
        [
          job.id,
          job.answer_key_version,
          SCORING_VERSION,
          job.normalisation_version,
        ]
      );

      if (audit.rowCount === 0) {
        throw new Error('Scored job is missing its audit record.');
      }

      await client.query('COMMIT');
      console.log('Duplicate event ignored; existing audit verified.');
      console.log('Job ID:', job.id);
      console.log('Raw score:', job.score);
      console.log('Normalised score:', job.normalised_score);
      return;
    }

    const keyResult = await client.query(
      'SELECT questions FROM answer_keys WHERE version = $1',
      [job.answer_key_version]
    );

    if (keyResult.rowCount === 0) {
      throw new Error(`Answer key not found: ${job.answer_key_version}`);
    }

    const configResult = await client.query(
      `SELECT
         version,
         shift_id,
         shift_mean,
         shift_std_dev,
         overall_mean,
         overall_std_dev
       FROM normalisation_configs
       WHERE version = $1 AND shift_id = $2`,
      [job.normalisation_version, job.shift_id]
    );

    if (configResult.rowCount === 0) {
      throw new Error(
        `Normalisation configuration not found: ${job.normalisation_version}, ${job.shift_id}`
      );
    }

    const config = configResult.rows[0];

    const calculated = calculateScore(
      job.answers,
      keyResult.rows[0].questions
    );

    const normalisedScore = calculateNormalisedScore(
      calculated.score,
      config
    );

    await client.query(
      `UPDATE scoring_jobs
       SET
         status = 'SCORED',
         score = $1,
         normalised_score = $2,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [calculated.score, normalisedScore, job.id]
    );

    await client.query(
      `INSERT INTO scoring_audit (
         scoring_job_id,
         candidate_id,
         answer_key_version,
         score,
         raw_score,
         normalised_score,
         correct,
         wrong,
         unanswered,
         scoring_version,
         normalisation_version,
         shift_id,
         shift_mean,
         shift_std_dev,
         overall_mean,
         overall_std_dev
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9,
         $10, $11, $12, $13, $14, $15, $16
       )
       ON CONFLICT (
         scoring_job_id,
         answer_key_version,
         scoring_version,
         normalisation_version
       ) DO NOTHING`,
      [
        job.id,
        job.candidate_id,
        job.answer_key_version,
        calculated.score,
        calculated.score,
        normalisedScore,
        calculated.correct,
        calculated.wrong,
        calculated.unanswered,
        SCORING_VERSION,
        job.normalisation_version,
        job.shift_id,
        config.shift_mean,
        config.shift_std_dev,
        config.overall_mean,
        config.overall_std_dev,
      ]
    );

    await client.query('COMMIT');

    console.log('Scoring completed successfully!');
    console.log('Candidate:', job.candidate_id);
    console.log('Job ID:', job.id);
    console.log('Raw score:', calculated.score);
    console.log('Normalised score:', normalisedScore);
    console.log('Answer key:', job.answer_key_version);
    console.log('Shift:', job.shift_id);
    console.log('Normalisation version:', job.normalisation_version);
    console.log('Scoring audit saved.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function startWorker() {
  try {
    const connection = await amqp.connect(process.env.RABBITMQ_URL);
    const channel = await connection.createConfirmChannel();

    await channel.assertExchange(EXCHANGE, 'direct', {
      durable: true,
    });

    await channel.assertQueue(QUEUE, {
      durable: true,
    });

    await channel.assertQueue(DLQ, {
      durable: true,
    });

    await channel.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);

    channel.prefetch(1);

    console.log('Scoring Worker connected to RabbitMQ');
    console.log(`Listening to queue: ${QUEUE}`);
    console.log(`Dead-letter queue ready: ${DLQ}`);
    console.log(`Maximum retries: ${MAX_RETRIES}`);
    console.log(`Scoring version: ${SCORING_VERSION}`);

    await channel.consume(QUEUE, async (message) => {
      if (!message) return;

      try {
        const event = JSON.parse(message.content.toString());

        if (event.eventType !== 'SCORING_REQUESTED') {
          throw new Error('Unsupported event type');
        }

        await processScoringJob(event.data);
        channel.ack(message);
      } catch (error) {
        console.error('Scoring job failed:', error.message);

        const previousRetries =
          Number(message.properties.headers?.['x-retry-count']) || 0;

        try {
          if (previousRetries < MAX_RETRIES) {
            const nextRetry = previousRetries + 1;

            channel.sendToQueue(QUEUE, message.content, {
              persistent: true,
              contentType: 'application/json',
              headers: {
                ...message.properties.headers,
                'x-retry-count': nextRetry,
              },
            });

            await channel.waitForConfirms();

            console.log(
              `Message scheduled for retry ${nextRetry}/${MAX_RETRIES}`
            );

            channel.ack(message);
          } else {
            channel.sendToQueue(DLQ, message.content, {
              persistent: true,
              contentType: 'application/json',
              headers: {
                ...message.properties.headers,
                'x-retry-count': previousRetries,
                'failure-reason': error.message,
              },
            });

            await channel.waitForConfirms();

            console.error(`Message moved to dead-letter queue: ${DLQ}`);
            channel.ack(message);
          }
        } catch (publishError) {
          console.error(
            'Could not publish retry/dead-letter message:',
            publishError
          );
          channel.nack(message, false, true);
        }
      }
    });
  } catch (error) {
    console.error('Scoring Worker startup failed:', error);
    process.exit(1);
  }
}

startWorker();
