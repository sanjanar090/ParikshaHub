const express = require('express');
const { Pool } = require('pg');

const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

router.post('/hub-uploads/start', async (req, res) => {
  try {
    const { hubId, batchId, expectedChunks } = req.body;

    if (!hubId || !batchId || !Number.isInteger(expectedChunks) || expectedChunks < 1) {
      return res.status(400).json({ message: 'Invalid upload details' });
    }

    const result = await pool.query(`
      INSERT INTO hub_upload_batches (hub_id, batch_id, expected_chunks)
      VALUES ($1, $2, $3)
      ON CONFLICT (hub_id, batch_id) DO NOTHING
    `, [hubId, batchId, expectedChunks]);

    const batch = await pool.query(`
      SELECT * FROM hub_upload_batches WHERE hub_id = $1 AND batch_id = $2
    `, [hubId, batchId]);

    if (batch.rows[0].expected_chunks !== expectedChunks) {
      return res.status(409).json({ message: 'Batch already exists with different chunk count' });
    }

    return res.status(200).json({
      batch: batch.rows[0],
      duplicateSubmission: result.rowCount === 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Could not start upload' });
  }
});

router.post('/hub-uploads/:batchId/chunks', async (req, res) => {
  const client = await pool.connect();
  try {
    const { chunkNumber, data } = req.body;
    const batchId = Number(req.params.batchId);

    if (!Number.isInteger(batchId) || !Number.isInteger(chunkNumber) ||
        chunkNumber < 1 || typeof data !== 'string' || !data) {
      return res.status(400).json({ message: 'Invalid chunk details' });
    }

    await client.query('BEGIN');

    const batchResult = await client.query(
      'SELECT * FROM hub_upload_batches WHERE id = $1 FOR UPDATE',
      [batchId]
    );

    if (!batchResult.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Upload batch not found' });
    }

    const batch = batchResult.rows[0];

    if (chunkNumber > batch.expected_chunks) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Chunk number exceeds expected count' });
    }

    if (batch.status === 'COMPLETED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Upload already completed' });
    }

    await client.query(`
      INSERT INTO hub_upload_chunks (batch_id, chunk_number, chunk_data)
      VALUES ($1, $2, $3)
      ON CONFLICT (batch_id, chunk_number) DO NOTHING
    `, [batchId, chunkNumber, data]);

    const count = await client.query(
      'SELECT COUNT(*)::int AS received FROM hub_upload_chunks WHERE batch_id = $1',
      [batchId]
    );

    const received = count.rows[0].received;
    const complete = received === batch.expected_chunks;

    if (complete) {
      await client.query(`
        UPDATE hub_upload_batches
        SET status = 'COMPLETED', completed_at = NOW()
        WHERE id = $1
      `, [batchId]);
    }

    await client.query('COMMIT');

    res.json({ batchId, receivedChunks: received, expectedChunks: batch.expected_chunks, status: complete ? 'COMPLETED' : 'UPLOADING' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ message: 'Chunk upload failed' });
  } finally {
    client.release();
  }
});

router.get('/hub-uploads/:batchId', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT b.id, b.hub_id, b.batch_id, b.expected_chunks, b.status,
             COUNT(c.id)::int AS received_chunks,
             ARRAY_AGG(c.chunk_number ORDER BY c.chunk_number)
               FILTER (WHERE c.chunk_number IS NOT NULL) AS received_chunk_numbers
      FROM hub_upload_batches b
      LEFT JOIN hub_upload_chunks c ON c.batch_id = b.id
      WHERE b.id = $1
      GROUP BY b.id
    `, [Number(req.params.batchId)]);

    if (!result.rowCount) return res.status(404).json({ message: 'Upload batch not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Could not retrieve upload status' });
  }
});

module.exports = router;
