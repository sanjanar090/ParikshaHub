import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { pool } from './db/pool';
import {
  connectRabbitMQ,
  isRabbitConnected,
} from './messaging/rabbitmq';
import evaluationRoutes from './routes/evaluationRoutes';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 4003);

app.use(cors());
app.use(express.json());

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      service: 'evaluation-service',
      status: 'healthy',
      database: 'connected',
      messageBroker: isRabbitConnected()
        ? 'connected'
        : 'disconnected',
    });
  } catch (error) {
    res.status(503).json({
      service: 'evaluation-service',
      status: 'unhealthy',
      database: 'disconnected',
    });
  }
});

app.use('/api', evaluationRoutes);

async function startServer() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS answer_keys (
        id UUID PRIMARY KEY,
        version VARCHAR(100) UNIQUE NOT NULL,
        questions JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS scoring_jobs (
        id UUID PRIMARY KEY,
        request_id VARCHAR(150) UNIQUE NOT NULL,
        candidate_id VARCHAR(150) NOT NULL,
        answer_key_version VARCHAR(100) NOT NULL,
        answers JSONB NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
        score NUMERIC(10,2),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('Evaluation database tables ready');

    await connectRabbitMQ();

    app.listen(PORT, () => {
      console.log(
        `Evaluation Service running at http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error('Evaluation Service startup failed:', error);
    process.exit(1);
  }
}

startServer();
