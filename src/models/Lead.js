import mongoose from 'mongoose';
import { CLIENT_SOURCES } from './Client.js';

export const LEAD_STATUSES = [
  'New',
  'Contacted',
  'Discussion',
  'Proposal Sent',
  'Negotiation',
  'Converted',
  'Lost',
];

const leadHistorySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true },
    status: { type: String, enum: LEAD_STATUSES },
    note: { type: String, trim: true, default: '' },
    followUpDate: { type: Date, default: null },
    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const leadSchema = new mongoose.Schema(
  {
    clientName: {
      type: String,
      required: [true, 'Client / Company name is required'],
      trim: true,
      maxlength: 140,
      index: true,
    },
    contactPerson: {
      type: String,
      required: [true, 'Contact person is required'],
      trim: true,
      maxlength: 120,
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
      maxlength: 30,
      index: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 140,
      default: '',
      index: true,
    },
    businessType: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    interestedService: {
      type: String,
      trim: true,
      maxlength: 140,
      default: '',
    },
    estimatedValue: {
      type: Number,
      min: 0,
      default: 0,
    },
    leadSource: {
      type: String,
      enum: CLIENT_SOURCES,
      default: 'Direct Contact',
    },
    leadStatus: {
      type: String,
      enum: LEAD_STATUSES,
      default: 'New',
      index: true,
    },
    nextFollowUpDate: {
      type: Date,
      default: null,
      index: true,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: '',
    },
    convertedClient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
    },
    convertedAt: {
      type: Date,
      default: null,
    },
    history: [leadHistorySchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

leadSchema.index({ leadStatus: 1, nextFollowUpDate: 1 });
leadSchema.index({ createdAt: -1 });

export default mongoose.model('Lead', leadSchema);
