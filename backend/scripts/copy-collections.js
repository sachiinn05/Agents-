// Copies records from the old collections into leads_generated and meetings_booked.
// Safe to run again: existing records are skipped, and the old collections are left untouched.
import 'dotenv/config';
import mongoose from 'mongoose';

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
for (const [from, to] of [['leads', process.env.LEADS_COLLECTION || 'leads_generated'], ['meetings', process.env.MEETINGS_COLLECTION || 'meetings_booked']]) {
  let copied = 0;
  for (const doc of await db.collection(from).find().toArray()) {
    const r = await db.collection(to).updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
    copied += r.upsertedCount;
  }
  console.log(`${from} -> ${to}: copied ${copied}, now ${await db.collection(to).countDocuments()}`);
}
await mongoose.disconnect();
