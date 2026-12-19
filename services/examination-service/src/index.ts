
import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import * as amqp from 'amqplib';
import { Pool } from 'pg';

dotenv.config();

const app = express();

const PORT = Number(process.env.PORT || 4002);

const EXCHANGE = 'pariksha.events';
const QUEUE = 'examination-application-events';
const ROUTING_KEY = 'application.submitted';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

let rabbitConnected = false;

app.use(cors());
app.use(express.json());
const hubUploadRoutes = require('./hubUploadRoutes');
app.use('/api', hubUploadRoutes);

interface ApplicationEvent {
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: string;
  data: {
    applicationId: string;
    name: string;
    email: string;
    districts: string[];
    accessibility: boolean;
  };
}

// Create the examination records table.
async function createDatabaseTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS examination_records (
      id BIGSERIAL PRIMARY KEY,
      application_id TEXT NOT NULL UNIQUE,
      candidate_name TEXT NOT NULL,
      email TEXT NOT NULL,
      district_preferences JSONB NOT NULL,
      accessibility_required BOOLEAN NOT NULL DEFAULT FALSE,
      application_event_id TEXT NOT NULL UNIQUE,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  console.log('Examination records table ready');
}

// Save an application event into the examination database table.
async function processApplicationEvent(
  event: ApplicationEvent
): Promise<void> {
  const {
    applicationId,
    name,
    email,
    districts,
    accessibility,
  } = event.data;

  if (
    !applicationId ||
    !name ||
    !email ||
    !Array.isArray(districts) ||
    typeof accessibility !== 'boolean' ||
    !event.eventId
  ) {
    throw new Error('Invalid application event data');
  }

  const result = await pool.query(
    `
      INSERT INTO examination_records (
        application_id,
        candidate_name,
        email,
        district_preferences,
        accessibility_required,
        application_event_id
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (application_id) DO NOTHING
      RETURNING id;
    `,
    [
      applicationId,
      name,
      email,
      JSON.stringify(districts),
      accessibility,
      event.eventId,
    ]
  );

  if (result.rowCount === 0) {
    console.log(
      'Duplicate application ignored:',
      applicationId
    );
  } else {
    console.log(
      'Examination record created:',
      applicationId
    );
  }
}

// Connect to RabbitMQ and consume application events.
async function connectRabbitMQ(): Promise<void> {
  const rabbitUrl = process.env.RABBITMQ_URL;

  if (!rabbitUrl) {
    throw new Error('RABBITMQ_URL is missing from .env');
  }

  const connection = await amqp.connect(rabbitUrl);
  const channel = await connection.createChannel();

  await channel.assertExchange(EXCHANGE, 'direct', {
    durable: true,
  });

  await channel.assertQueue(QUEUE, {
    durable: true,
  });

  await channel.bindQueue(
    QUEUE,
    EXCHANGE,
    ROUTING_KEY
  );

  await channel.prefetch(1);

  rabbitConnected = true;

  console.log('Examination Service connected to RabbitMQ');
  console.log('Listening to queue:', QUEUE);

  await channel.consume(
    QUEUE,
    async (message) => {
      if (!message) {
        return;
      }

      try {
        const event = JSON.parse(
          message.content.toString()
        ) as ApplicationEvent;

        if (
          event.eventType !== 'APPLICATION_SUBMITTED' ||
          event.eventVersion !== 1
        ) {
          throw new Error('Unsupported application event');
        }

        await processApplicationEvent(event);

        // Acknowledge only after the database save succeeds.
        channel.ack(message);
      } catch (error) {
        console.error('Event processing failed:', error);

        // Requeue the message if processing fails.
        channel.nack(message, false, true);
      }
    },
    {
      noAck: false,
    }
  );
}


// Run deterministic, capacity-safe allocation for one shift.
app.post('/api/allocations/run', async (req: Request, res: Response) => {
  const { shiftId } = req.body;

  if (typeof shiftId !== 'string' || !shiftId.trim()) {
    return res.status(400).json({
      message: 'A valid shiftId is required',
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Serialize allocation runs for this shift.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [shiftId]
    );

    // Lock candidates in deterministic application-received order.
    const candidates = await client.query(
      `
        SELECT
          er.application_id,
          er.district_preferences,
          er.accessibility_required
        FROM examination_records er
        WHERE NOT EXISTS (
          SELECT 1
          FROM candidate_allocations ca
          WHERE ca.application_id = er.application_id
        )
        ORDER BY er.received_at ASC, er.id ASC
        FOR UPDATE
      `
    );

    // Lock the centres for this shift while allocation is running.
    const centres = await client.query(
      `
        SELECT id, centre_name, district, capacity,
               accessibility_capacity
        FROM examination_centres
        WHERE shift_id = $1
        ORDER BY id
        FOR UPDATE
      `,
      [shiftId]
    );

    const allocated: Array<{
      applicationId: string;
      centre: string;
      district: string;
      seatNumber: number;
    }> = [];

    const unallocated: string[] = [];

    for (const candidate of candidates.rows) {
      const preferences = candidate.district_preferences as string[];
      let assigned = false;

      for (const district of preferences) {
        const centre = centres.rows.find(
          (item) => item.district === district
        );

        if (!centre) continue;

        const counts = await client.query(
          `
            SELECT
              COUNT(*)::int AS total,
              COUNT(*) FILTER (
                WHERE accessibility_required = TRUE
              )::int AS accessible
            FROM candidate_allocations
            WHERE centre_id = $1 AND shift_id = $2
          `,
          [centre.id, shiftId]
        );

        const total = counts.rows[0].total as number;
        const accessible = counts.rows[0].accessible as number;

        if (total >= centre.capacity) continue;

        const nonAccessible = total - accessible;

        if (candidate.accessibility_required) {
          if (accessible >= centre.accessibility_capacity) continue;
        } else {
          // Reserve accessibility seats for eligible candidates.
          const generalCapacity =
            centre.capacity - centre.accessibility_capacity;

          if (nonAccessible >= generalCapacity) continue;
        }

        const seatNumber = total + 1;

        await client.query(
          `
            INSERT INTO candidate_allocations (
              application_id,
              centre_id,
              shift_id,
              seat_number,
              allocated_district,
              accessibility_required
            )
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            candidate.application_id,
            centre.id,
            shiftId,
            seatNumber,
            district,
            candidate.accessibility_required,
          ]
        );

        allocated.push({
          applicationId: candidate.application_id,
          centre: centre.centre_name,
          district,
          seatNumber,
        });

        assigned = true;
        break;
      }

      if (!assigned) {
        unallocated.push(candidate.application_id);
      }
    }

    await client.query('COMMIT');

    return res.status(200).json({
      message: 'Allocation run completed',
      shiftId,
      allocatedCount: allocated.length,
      unallocatedCount: unallocated.length,
      allocated,
      unallocated,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Allocation failed:', error);

    return res.status(500).json({
      message: 'Allocation failed; transaction rolled back',
    });
  } finally {
    client.release();
  }
});

// Look up one candidate's allocation.
app.get(
  '/api/allocations/:applicationId',
  async (req: Request, res: Response) => {
    try {
      const result = await pool.query(
        `
          SELECT
            ca.application_id,
            ca.shift_id,
            ca.seat_number,
            ca.allocated_district,
            ca.accessibility_required,
            ec.centre_name
          FROM candidate_allocations ca
          JOIN examination_centres ec ON ec.id = ca.centre_id
          WHERE ca.application_id = $1
        `,
        [req.params.applicationId]
      );

      if (result.rowCount === 0) {
        return res.status(404).json({
          message: 'No allocation found',
        });
      }

      return res.json(result.rows[0]);
    } catch (error) {
      console.error('Allocation lookup failed:', error);
      return res.status(500).json({
        message: 'Could not retrieve allocation',
      });
    }
  }
);
// Health-check endpoint.
app.get('/health', async (_req: Request, res: Response) => {
  try {
    await pool.query('SELECT 1');

    if (!rabbitConnected) {
      throw new Error('RabbitMQ is disconnected');
    }

    return res.status(200).json({
      service: 'examination-service',
      status: 'healthy',
      database: 'connected',
      messageBroker: 'connected',
    });
  } catch {
    return res.status(503).json({
      service: 'examination-service',
      status: 'unavailable',
      database: 'unknown',
      messageBroker: rabbitConnected
        ? 'connected'
        : 'disconnected',
    });
  }
});

// Start the service.
async function startServer(): Promise<void> {
  try {
    await createDatabaseTable();

    await connectRabbitMQ();

    app.listen(PORT, () => {
      console.log(
        `Examination Service running at http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error(
      'Examination Service startup failed:',
      error
    );

    await pool.end().catch(() => undefined);

    process.exit(1);
  }
}

startServer();



