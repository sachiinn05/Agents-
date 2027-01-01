import mongoose from 'mongoose';

export const MEETING_STATUSES = ['booked', 'cancelled'];

const meetingSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent' },
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', index: true },
  interactionId: { type: String, default: '', index: true }, // the call it was booked on
  name: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  email: { type: String, default: '', trim: true, lowercase: true },
  purpose: { type: String, default: '' },
  startsAt: { type: Date, required: true },
  durationMin: { type: Number, default: 30 },
  location: { type: String, default: '' }, // meeting link or address
  status: { type: String, enum: MEETING_STATUSES, default: 'booked' },
  calendarEventId: { type: String, default: '' }, // set when the event was created in the connected Google Calendar
  calendarError: { type: String, default: '' },
  // Latest follow-up call: calling, confirmed, reschedule, cancel, callback, wrong_person, do_not_call, voicemail, unclear, no_answer, busy, failed
  followUp: { type: new mongoose.Schema({ status: String, note: String, at: Date, attempt: mongoose.Schema.Types.ObjectId, call: mongoose.Schema.Types.ObjectId }, { _id: false }), default: undefined },
  uid: { type: String, required: true, unique: true }, // calendar event id
  notifications: { type: [{ _id: false, channel: String, to: String, status: String, provider: String, at: Date, error: String }], default: [] },
}, { timestamps: true, collection: process.env.MEETINGS_COLLECTION || 'meetings_booked' });

export const Meeting = mongoose.models.Meeting || mongoose.model('Meeting', meetingSchema);
