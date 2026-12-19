
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import * as amqp from 'amqplib';
import { PrismaClient } from '@prisma/client';
import paymentRoutes from './paymentRoutes';

dotenv.config();

const app = express();
const prisma = new PrismaClient();

const PORT = Number(process.env.PORT || 4001);
const EXCHANGE = 'pariksha.events';
const QUEUE = 'application-events';
const ROUTING_KEY = 'application.submitted';

let eventChannel: any = null;
let rabbitConnection: any = null;

app.use(cors());
app.use(express.json());
app.use('/api', paymentRoutes);

app.get('/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      service: 'application-service',
      status: 'healthy',
      database: 'connected',
      messageBroker: eventChannel ? 'connected' : 'disconnected',
    });
  } catch (error) {
    res.status(503).json({
      service: 'application-service',
      status: 'unhealthy',
      error: 'Database connection failed',
    });
  }
});

app.post('/api/applications', async (req, res) => {
  try {
    const {
      name,
      dob,
      email,
      mobile,
      districts,
      accessibility,
    } = req.body;

    if (
      !name ||
      !dob ||
      !email ||
      !mobile ||
      !Array.isArray(districts) ||
      districts.length !== 3
    ) {
      return res.status(400).json({
        message: 'Please provide all required application details.',
      });
    }

    const application = await prisma.application.create({
      data: {
        name,
        dob: new Date(dob),
        email,
        mobile,
        districts,
        accessibility: Boolean(accessibility),
        status: 'RECEIVED',
      },
    });

    const event = {
      eventId: crypto.randomUUID(),
      eventType: 'APPLICATION_SUBMITTED',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      data: {
        applicationId: application.id,
        name: application.name,
        email: application.email,
        districts: application.districts,
        accessibility: application.accessibility,
      },
    };

    if (!eventChannel) {
      throw new Error('RabbitMQ is not connected');
    }

    eventChannel.publish(
      EXCHANGE,
      ROUTING_KEY,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        contentType: 'application/json',
      }
    );

    await eventChannel.waitForConfirms();

    return res.status(201).json({
      message: 'Application submitted successfully.',
      applicationId: application.id,
      status: application.status,
    });
  } catch (error: any) {
    console.error('Application submission error:', error);

    if (error.code === 'P2002') {
      return res.status(409).json({
        message: 'An application with this email already exists.',
      });
    }

    return res.status(500).json({
      message: 'Unable to submit application. Please try again.',
    });
  }
});

async function startServer() {
  try {
    rabbitConnection = await amqp.connect(
      process.env.RABBITMQ_URL!
    );

    eventChannel = await rabbitConnection.createConfirmChannel();

    await eventChannel.assertExchange(EXCHANGE, 'direct', {
      durable: true,
    });

    await eventChannel.assertQueue(QUEUE, {
      durable: true,
    });

    await eventChannel.bindQueue(
      QUEUE,
      EXCHANGE,
      ROUTING_KEY
    );

    console.log('RabbitMQ connected successfully');
    console.log(`Event queue ready: ${QUEUE}`);

    app.listen(PORT, () => {
      console.log(
        `Application Service running at http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error('Application Service startup failed:', error);
    process.exit(1);
  }
}

startServer();

