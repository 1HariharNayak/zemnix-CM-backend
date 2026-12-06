import mongoose from 'mongoose';

export const PROJECT_STATUSES = [
  'Not Started',
  'Ongoing',
  'On Hold',
  'Completed',
  'Cancelled',
];

export const CONFIRMATION_STATUSES = ['Confirmed', 'Not Specified'];

export const PROJECT_PAYMENT_STATUSES = [
  'Not Specified',
  'Payment Not Received',
  'Advance Not Received',
  'Partially Paid',
  'Paid',
];

const projectSchema = new mongoose.Schema(
  {
    seedKey: {
      type: String,
      trim: true,
      default: null,
    },
    projectName: {
      type: String,
      required: [true, 'Project name is required'],
      trim: true,
      maxlength: 160,
      index: true,
    },
    client: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: [true, 'Client is required'],
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: '',
    },
    projectType: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    confirmationStatus: {
      type: String,
      enum: CONFIRMATION_STATUSES,
      default: 'Not Specified',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PROJECT_PAYMENT_STATUSES,
      default: 'Not Specified',
      index: true,
    },
    startDate: {
      type: Date,
      default: null,
    },
    expectedCompletionDate: {
      type: Date,
      default: null,
    },
    actualCompletionDate: {
      type: Date,
      default: null,
    },
    totalAmount: {
      type: Number,
      min: [0, 'Total amount cannot be negative'],
      default: null,
    },
    advanceAmount: {
      type: Number,
      min: [0, 'Advance amount cannot be negative'],
      default: null,
    },
    totalReceived: {
      type: Number,
      default: null,
    },
    remainingAmount: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: PROJECT_STATUSES,
      default: 'Not Started',
      index: true,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: '',
    },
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

projectSchema.index(
  { seedKey: 1 },
  {
    unique: true,
    partialFilterExpression: { seedKey: { $type: 'string' } },
  }
);
projectSchema.index({ client: 1, status: 1 });
projectSchema.index({ status: 1, createdAt: -1 });
projectSchema.index({ remainingAmount: 1 });

export default mongoose.model('Project', projectSchema);
