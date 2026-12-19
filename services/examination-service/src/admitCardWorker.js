const { Pool } = require('pg');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const crash = process.env.CRASH_AFTER_CLAIM === '1';

async function run() {
  let processed = 0;

  try {
    while (true) {
      const claimed = await pool.query(`
        UPDATE admit_card_jobs
        SET status = 'PROCESSING',
            attempts = attempts + 1,
            locked_at = NOW()
        WHERE id = (
          SELECT id FROM admit_card_jobs
          WHERE status = 'PENDING'
             OR (status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '5 seconds')
          ORDER BY created_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING id, application_id
      `);

      if (!claimed.rowCount) break;

      const job = claimed.rows[0];
      console.log('Claimed:', job.application_id);

      if (crash) {
        console.log('SIMULATED CRASH after claiming job:', job.id);
        process.exit(99);
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const candidate = await client.query(`
          SELECT er.application_id, ca.centre_id, ca.shift_id, ca.seat_number,
                 ec.centre_name
          FROM examination_records er
          JOIN candidate_allocations ca ON ca.application_id = er.application_id
          JOIN examination_centres ec ON ec.id = ca.centre_id
          WHERE er.application_id = $1
        `, [job.application_id]);

        if (!candidate.rowCount) throw new Error('Candidate allocation missing');

        const c = candidate.rows[0];
        const cardNumber = 'ADMIT-' + c.application_id;

        await client.query(`
          INSERT INTO admit_cards(application_id, card_number, storage_path)
          VALUES ($1, $2, $3)
          ON CONFLICT (application_id) DO NOTHING
        `, [c.application_id, cardNumber, 'generated/' + cardNumber + '.pdf']);

        await client.query(`
          UPDATE admit_card_jobs
          SET status = 'COMPLETED', completed_at = NOW(), locked_at = NULL
          WHERE id = $1
        `, [job.id]);

        await client.query('COMMIT');
        processed++;
        console.log('Completed:', cardNumber);
      } catch (err) {
        await client.query('ROLLBACK');
        await pool.query(`
          UPDATE admit_card_jobs SET status = 'PENDING', locked_at = NULL
          WHERE id = $1
        `, [job.id]);
        throw err;
      } finally {
        client.release();
      }
    }

    console.log('Worker finished. Cards processed:', processed);
  } finally {
    await pool.end();
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});

