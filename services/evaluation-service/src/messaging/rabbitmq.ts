import * as amqp from 'amqplib';

const EXCHANGE = 'pariksha.events';

let connection: any;
let channel: any;

export async function connectRabbitMQ() {
  connection = await amqp.connect(process.env.RABBITMQ_URL!);
  channel = await connection.createConfirmChannel();

  await channel.assertExchange(EXCHANGE, 'direct', {
    durable: true,
  });

  console.log('Evaluation Service connected to RabbitMQ');
}

export async function publishEvent(
  routingKey: string,
  event: object
) {
  if (!channel) {
    throw new Error('RabbitMQ is not connected');
  }

  channel.publish(
    EXCHANGE,
    routingKey,
    Buffer.from(JSON.stringify(event)),
    {
      persistent: true,
      contentType: 'application/json',
    }
  );

  await channel.waitForConfirms();
}

export function isRabbitConnected() {
  return Boolean(channel);
}
