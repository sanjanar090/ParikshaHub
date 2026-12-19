
const amqp = require('amqplib');

const RABBITMQ_URL =
  'amqp://pariksha:pariksha_dev_password@localhost:5672';

const QUEUE = 'application-events';

async function startWorker() {
  try {
    const connection = await amqp.connect(RABBITMQ_URL);
    const channel = await connection.createChannel();

    await channel.assertQueue(QUEUE, {
      durable: true,
    });

    channel.prefetch(1);

    console.log('Application Processing Worker started!');
    console.log(`Listening to queue: ${QUEUE}`);

    await channel.consume(QUEUE, async (message) => {
      if (!message) return;

      try {
        const event = JSON.parse(message.content.toString());

        if (
          event.eventType !== 'APPLICATION_SUBMITTED' ||
          !event.data?.applicationId
        ) {
          throw new Error('Invalid application event');
        }

        console.log('\nNew application received!');
        console.log('Event ID:', event.eventId);
        console.log('Application ID:', event.data.applicationId);
        console.log('Candidate:', event.data.name);
        console.log('Email:', event.data.email);
        console.log('Districts:', event.data.districts);

        console.log('Application event processed successfully.');

        channel.ack(message);
      } catch (error) {
        console.error('Message processing failed:', error);
        channel.nack(message, false, false);
      }
    }, {
      noAck: false,
    });
  } catch (error) {
    console.error('Worker failed to start:', error);
    process.exit(1);
  }
}

startWorker();
