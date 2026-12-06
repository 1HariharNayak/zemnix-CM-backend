import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { ApiError } from '../middleware/errorHandler.js';

const signToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      throw new ApiError(400, 'Email and password are required.');
    }

    const user = await User.findOne({ email: String(email).trim().toLowerCase() }).select(
      '+password'
    );

    if (!user || !(await user.comparePassword(String(password)))) {
      throw new ApiError(401, 'Invalid email or password.');
    }

    const token = signToken(user._id);
    const safeUser = user.toJSON();

    res.json({
      token,
      user: safeUser,
    });
  } catch (err) {
    next(err);
  }
};

export const getMe = async (req, res, next) => {
  try {
    const founders = await User.find({ slot: { $in: ['founder1', 'founder2'] } })
      .select('name email slot title createdAt')
      .sort({ slot: 1 });

    res.json({
      user: req.user,
      founders,
    });
  } catch (err) {
    next(err);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const { name, title } = req.body;
    if (!name || !String(name).trim()) {
      throw new ApiError(400, 'Name is required.');
    }

    const user = await User.findById(req.user._id);
    if (!user) throw new ApiError(404, 'User not found.');

    user.name = String(name).trim();
    if (title !== undefined) {
      user.title = String(title).trim() || 'Co-Founder';
    }
    await user.save();

    res.json({ user: user.toJSON() });
  } catch (err) {
    next(err);
  }
};

export const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      throw new ApiError(400, 'Current password and new password are required.');
    }
    if (String(newPassword).length < 8) {
      throw new ApiError(400, 'New password must be at least 8 characters long.');
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) throw new ApiError(404, 'User not found.');

    const isMatch = await user.comparePassword(String(currentPassword));
    if (!isMatch) {
      throw new ApiError(400, 'Current password is incorrect.');
    }

    user.password = String(newPassword);
    await user.save();

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
};
