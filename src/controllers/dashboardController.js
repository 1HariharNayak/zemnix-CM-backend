import Client from '../models/Client.js';
import Lead from '../models/Lead.js';
import Project from '../models/Project.js';
import Payment from '../models/Payment.js';
import Activity from '../models/Activity.js';

export const getDashboardData = async (_req, res, next) => {
  try {
    const now = new Date();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      totalClients,
      activeClients,
      totalPotentialClients,
      totalLeadsCount,
      confirmedProjects,
      ongoingProjects,
      notStartedProjects,
      completedProjects,
      advancePendingProjects,
      paymentAgg,
      projectAgg,
      recentClients,
      recentProjects,
      recentPayments,
      upcomingFollowUps,
      recentActivities,
      monthlyRevenueRaw,
      leadPipelineRaw,
      projectStatusRaw,
    ] = await Promise.all([
      Client.countDocuments(),
      Client.countDocuments({ status: 'Active' }),
      Lead.countDocuments({ leadStatus: { $nin: ['Converted', 'Lost'] } }),
      Lead.countDocuments(),
      Project.countDocuments({ confirmationStatus: 'Confirmed' }),
      Project.countDocuments({ status: 'Ongoing' }),
      Project.countDocuments({ status: 'Not Started' }),
      Project.countDocuments({ status: 'Completed' }),
      Project.countDocuments({
        status: { $ne: 'Cancelled' },
        paymentStatus: { $in: ['Payment Not Received', 'Advance Not Received'] },
      }),
      Payment.aggregate([
        {
          $group: {
            _id: null,
            totalRevenueReceived: { $sum: '$signedAmount' },
          },
        },
      ]),
      Project.aggregate([
        { $match: { status: { $ne: 'Cancelled' } } },
        {
          $group: {
            _id: null,
            knownValueCount: {
              $sum: { $cond: [{ $ne: ['$totalAmount', null] }, 1, 0] },
            },
            unknownValueProjectsCount: {
              $sum: { $cond: [{ $eq: ['$totalAmount', null] }, 1, 0] },
            },
            totalProjectValue: {
              $sum: { $ifNull: ['$totalAmount', 0] },
            },
            totalOutstandingAmount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ['$totalAmount', null] },
                      { $gt: ['$remainingAmount', 0] },
                    ],
                  },
                  '$remainingAmount',
                  0,
                ],
              },
            },
            totalPendingPayments: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ['$totalAmount', null] },
                      { $gt: ['$remainingAmount', 0] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      Client.find()
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('createdBy', 'name'),
      Project.find()
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('client', 'clientName status'),
      Payment.find()
        .sort({ paymentDate: -1, createdAt: -1 })
        .limit(5)
        .populate('client', 'clientName')
        .populate('project', 'projectName'),
      Lead.find({
        leadStatus: { $nin: ['Converted', 'Lost'] },
        nextFollowUpDate: { $ne: null },
      })
        .sort({ nextFollowUpDate: 1 })
        .limit(8)
        .populate('updatedBy', 'name'),
      Activity.find()
        .sort({ createdAt: -1 })
        .limit(10)
        .populate('performedBy', 'name'),
      Payment.aggregate([
        { $match: { paymentDate: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: {
              year: { $year: '$paymentDate' },
              month: { $month: '$paymentDate' },
            },
            amount: { $sum: '$signedAmount' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
      Lead.aggregate([
        {
          $group: {
            _id: '$leadStatus',
            count: { $sum: 1 },
            estimatedValue: { $sum: '$estimatedValue' },
          },
        },
      ]),
      Project.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const revenueMap = new Map(
      monthlyRevenueRaw.map((item) => [
        `${item._id.year}-${item._id.month}`,
        Number((item.amount || 0).toFixed(2)),
      ])
    );

    const monthlyRevenue = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      monthlyRevenue.push({
        label: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
        amount: revenueMap.get(key) || 0,
      });
    }

    const pAgg = projectAgg[0] || {};
    const hasKnownValues = (pAgg.knownValueCount || 0) > 0;

    const totalRevenueReceived = Number((paymentAgg[0]?.totalRevenueReceived || 0).toFixed(2));
    const totalOutstandingAmount = hasKnownValues
      ? Number((pAgg.totalOutstandingAmount || 0).toFixed(2))
      : null;
    const totalPendingPayments = pAgg.totalPendingPayments || 0;
    const totalProjectValue = hasKnownValues
      ? Number((pAgg.totalProjectValue || 0).toFixed(2))
      : null;

    res.json({
      stats: {
        totalClients,
        activeClients,
        totalPotentialClients,
        totalLeadsCount,
        confirmedProjects,
        ongoingProjects,
        notStartedProjects,
        completedProjects,
        advancePendingProjects,
        totalRevenueReceived,
        totalPendingPayments,
        totalOutstandingAmount,
        unknownValueProjectsCount: pAgg.unknownValueProjectsCount || 0,
        totalProjectValue,
      },
      recentClients,
      recentProjects,
      recentPayments,
      upcomingFollowUps,
      recentActivities,
      charts: {
        monthlyRevenue,
        leadPipeline: leadPipelineRaw,
        projectStatusBreakdown: projectStatusRaw,
      },
    });
  } catch (err) {
    next(err);
  }
};
