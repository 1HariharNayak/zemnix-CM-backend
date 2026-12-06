import express from 'express';
import {
  createPayment,
  createRefund,
  deletePayment,
  getPayments,
  updatePayment,
} from '../controllers/paymentController.js';
import { protect } from '../middleware/auth.js';

const router = express.Router();

router.use(protect);
router.route('/').get(getPayments).post(createPayment);
router.post('/refund', createRefund);
router.route('/:id').put(updatePayment).delete(deletePayment);

export default router;
