const amqp = require('amqplib');
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

const EXCHANGE = 'pariksha.events';
const QUEUE = 'scoring-jobs';
const DLQ = 'scoring-jobs.dlq';
const ROUTING_KEY = 'scoring.requested';
const MAX_RETRIES = 3;

const SCORING_VERSION = 'scoring-v1';
const NORMALISATION_VERSION = 'normalisation-v1';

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

    if (submitted === undefined || submitted === null || submitted === '') {
      unanswered++;
      continue;
    }

    const acceptedAnswers = Array.isArray(question.correctAnswers)
      ? question.correctAnswers
      : [question.correctAnswer];

    if (acceptedAnswers.includes(submitted)) {
      score += 1;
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
    unanswered
  };
}

async function saveAudit(client, job, result) {
  await client.query(
    `INSERT INTO scoring_audit (
      scoring_job_id,
      candidate_id,
      answer_key_version,
      score,
      correct,
      wrong,
      unanswered,
      scoring_version,
      normalisation_version
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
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
      result.score,
      result.correct,
      result.wrong,
      result.unanswered,
      SCORING_VERSION,
      NORMALISATION_VERSION
    ]
  );
}

async function processScoringJob(data) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT id, candidate_id, answer_key_version,
              answers, status, score
       FROM scoring_jobs
       WHERE id = $1
       FOR UPDATE`,
      [data.jobId]
    );

    if (result.rowCount === 0) {
      throw new Error(`Scoring job not found: ${data.jobId}`);
    }

    const job = result.rows[0];

    const keyResult = await client.query(
      'SELECT questions FROM answer_keys WHERE version = $1',
      [job.answer_key_version]
    );

    if (keyResult.rowCount === 0) {
      throw new Error(`Answer key not found: ${job.answer_key_version}`);
    }

    const scoreResult = calculateScore(
      job.answers,
      keyResult.rows[0].questions
    );

    if (job.status === 'SCORED') {
      await saveAudit(client, job, {
        ...scoreResult,
        score: Number(job.score)
      });

      console.log(`Duplicate event ignored. Already scored: ${job.id}`);
      console.log('Audit record checked.');

      await client.query('COMMIT');
      return;
    }

    await client.query(
      `UPDATE scoring_jobs
       SET status = 'SCORED',
           score = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [scoreResult.score, job.id]
    );

    await saveAudit(client, job, scoreResult);

    await client.query('COMMIT');

    console.log('Scoring completed successfully!');
    console.log('Candidate:', job.candidate_id);
    console.log('Job ID:', job.id);
    console.log('Score:', scoreResult.score);
    console.log('Correct:', scoreResult.correct);
    console.log('Wrong:', scoreResult.wrong);
    console.log('Unanswered:', scoreResult.unanswered);
    console.log('Answer key:', job.answer_key_version);
    console.log('Scoring version:', SCORING_VERSION);
    console.log('Normalisation version:', NORMALISATION_VERSION);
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

    await channel.assertExchange(EXCHANGE, 'direct', { durable: true });
    await channel.assertQueue(QUEUE, { durable: true });
    await channel.assertQueue(DLQ, { durable: true });
    await channel.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);

    channel.prefetch(1);

    console.log('Scoring Worker connected to RabbitMQ');
    console.log(`Listening to queue: ${QUEUE}`);
    console.log(`Dead-letter queue ready: ${DLQ}`);
    console.log(`Maximum retries: ${MAX_RETRIES}`);
    console.log(`Scoring version: ${SCORING_VERSION}`);
    console.log(`Normalisation version: ${NORMALISATION_VERSION}`);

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
                'x-retry-count': nextRetry
              }
            });

            await channel.waitForConfirms();
            console.log(`Message scheduled for retry ${nextRetry}/${MAX_RETRIES}`);
            channel.ack(message);
          } else {
            channel.sendToQueue(DLQ, message.content, {
              persistent: true,
              contentType: 'application/json',
              headers: {
                ...message.properties.headers,
                'x-retry-count': previousRetries,
                'failure-reason': error.message
              }
            });

            await channel.waitForConfirms();
            console.error(`Message moved to dead-letter queue: ${DLQ}`);
            channel.ack(message);
          }
        } catch (publishError) {
          console.error('Could not publish retry/dead-letter message:', publishError);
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
