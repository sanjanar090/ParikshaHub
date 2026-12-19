import { Router } from 'express';
import { PrismaClient } from '@prisma/client';

const router = Router();
const prisma = new PrismaClient();

router.post('/payments/initiate', async (req, res) => {
  try {
    const { applicationId, idempotencyKey } = req.body;

    if (!applicationId || !idempotencyKey) {
      return res.status(400).json({ message: 'applicationId and idempotencyKey are required' });
    }

    const application = await prisma.application.findUnique({
      where: { id: applicationId },
    });

    if (!application) {
      return res.status(404).json({ message: 'Application not found' });
    }

    await prisma.$executeRaw`
      INSERT INTO payments (application_id, idempotency_key, amount, status)
      VALUES (${applicationId}, ${idempotencyKey}, 500, 'PENDING')
      ON CONFLICT (idempotency_key) DO NOTHING
    `;

    const rows = await prisma.$queryRaw`
      SELECT id, application_id, idempotency_key, amount, status
      FROM payments
      WHERE idempotency_key = ${idempotencyKey}
    ` as any[];

    const payment = rows[0];

    if (payment.application_id !== applicationId) {
      return res.status(409).json({ message: 'Idempotency key already belongs to another application' });
    }

    return res.status(200).json({
      message: 'Payment request accepted',
      payment,
      reused: payment.status !== 'PENDING',
    });
  } catch (error) {
    console.error('Payment initiation failed:', error);
    return res.status(500).json({ message: 'Payment initiation failed' });
  }
});

router.post('/payments/callback', async (req, res) => {
  try {
    const { idempotencyKey, gatewayTransactionId, status } = req.body;

    if (
      !idempotencyKey ||
      !gatewayTransactionId ||
      !['SUCCESS', 'FAILED'].includes(status)
    ) {
      return res.status(400).json({ message: 'Invalid payment callback' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const payments = await tx.$queryRaw`
        SELECT id, status
        FROM payments
        WHERE idempotency_key = ${idempotencyKey}
        FOR UPDATE
      ` as any[];

      if (!payments.length) {
        return { notFound: true };
      }

      await tx.$executeRaw`
        INSERT INTO payment_gateway_events (
          idempotency_key, gateway_transaction_id, callback_status
        )
        VALUES (
          ${idempotencyKey}, ${gatewayTransactionId}, ${status}
        )
        ON CONFLICT DO NOTHING
      `;

      await tx.$executeRaw`
        UPDATE payments
        SET status = ${status},
            gateway_transaction_id = ${gatewayTransactionId},
            updated_at = NOW()
        WHERE idempotency_key = ${idempotencyKey}
          AND status = 'PENDING'
      `;

      const updated = await tx.$queryRaw`
        SELECT id, application_id, idempotency_key,
               gateway_transaction_id, amount, status
        FROM payments
        WHERE idempotency_key = ${idempotencyKey}
      ` as any[];

      return { payment: updated[0] };
    });

    if (result.notFound) {
      return res.status(404).json({ message: 'Payment not found' });
    }

    return res.json({
      message: 'Callback processed safely',
      payment: result.payment,
    });
  } catch (error) {
    console.error('Payment callback failed:', error);
    return res.status(500).json({ message: 'Payment callback failed' });
  }
});

router.get('/payments/:idempotencyKey', async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`
      SELECT id, application_id, idempotency_key,
             gateway_transaction_id, amount, status
      FROM payments
      WHERE idempotency_key = ${req.params.idempotencyKey}
    ` as any[];

    if (!rows.length) {
      return res.status(404).json({ message: 'Payment not found' });
    }

    return res.json(rows[0]);
  } catch (error) {
    return res.status(500).json({ message: 'Payment lookup failed' });
  }
});

export default router;
