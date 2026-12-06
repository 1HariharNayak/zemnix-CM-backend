import mongoose from 'mongoose';

export const PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Other'];
export const PAYMENT_TYPES = [
  'Advance',
  'Partial Payment',
  'Final Payment',
  'Refund',
  'Adjustment',
];
export const ENTRY_TYPES = ['Payment', 'Refund', 'Adjustment'];

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    previousAmount: { type: Number },
    newAmount: { type: Number },
    previousSignedAmount: { type: Number },
    newSignedAmount: { type: Number },
    previousPaymentType: { type: String },
    newPaymentType: { type: String },
    reason: { type: String, trim: true, default: '' },
    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const paymentSchema = new mongoose.Schema(
  {
    client: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      required: [true, 'Client is required'],
      index: true,
    },
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: [true, 'Project is required'],
      index: true,
    },
    entryType: {
      type: String,
      enum: ENTRY_TYPES,
      default: 'Payment',
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Payment amount is required'],
    },
    signedAmount: {
      type: Number,
      required: true,
    },
    paymentDate: {
      type: Date,
      required: [true, 'Payment date is required'],
      default: Date.now,
      index: true,
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'Bank Transfer',
      required: true,
    },
    transactionRef: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
      index: true,
    },
    paymentType: {
      type: String,
      enum: PAYMENT_TYPES,
      default: 'Partial Payment',
      required: true,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    adjustmentReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    relatedPayment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
    },
    auditHistory: [auditEntrySchema],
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

paymentSchema.index({ project: 1, paymentDate: -1 });
paymentSchema.index({ client: 1, paymentDate: -1 });
paymentSchema.index(
  { project: 1, transactionRef: 1, entryType: 1 },
  {
    unique: true,
    partialFilterExpression: {
      transactionRef: { $gt: '' },
      entryType: 'Payment',
    },
  }
);

export default mongoose.model('Payment', paymentSchema);
