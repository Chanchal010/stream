const User = require("../../Models/auth/user/user.model");
const Price = require("../../Models/gift/price.model");
const Gift = require("../../Models/gift/gift.model");
const Video = require("../../Models/auth/user/video.model");
const Transaction = require("../../Models/transaction/transaction.model");
const VideoPurchase = require("../../Models/auth/user/video-purchase.model");
const VideoAnalytics = require("../../Models/auth/user/video-analytics.model");
const mongoose = require("mongoose");

// Get user wallet info (both regular and creator wallet)
const getUserWallet = async (req, res) => {
    try {
        const userId = req.user._id;

        const user = await User.findById(userId)
            .select("wallet creatorWallet");

        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        return res.status(200).json({
            status: 200,
            message: "User wallet retrieved successfully",
            data: {
                wallet: user.wallet,
                creatorWallet: user.creatorWallet
            }
        });
    } catch (error) {
        console.error("Error retrieving user wallet:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve user wallet",
            error: error.message
        });
    }
};

/**
 * Get non-creator user wallet info (regular wallet only)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getNonCreatorWallet = async (req, res) => {
    try {
        const userId = req.user._id;

        // Get user with only regular wallet information
        const user = await User.findById(userId)
            .select("wallet username email profilePicture isStreamCreator");

        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Calculate wallet statistics
        const walletStats = {
            currentBalance: user.wallet.diamonds || 0,
            lastRechargeDate: user.wallet.lastRechargeDate || null,
            lastUpdated: user.wallet.lastUpdated || null,
            version: user.wallet.version || 0
        };

        // Get recent transactions for this user (last 5 transactions)
        const recentTransactions = await Transaction.find({
            user: userId,
            $or: [
                { type: "PURCHASE" },
                { type: "VIDEO_CALL" },
                { type: "AUDIO_CALL" },
                { type: "MESSAGING" },
                { type: "GIFT" },
                { type: "VIDEO_PURCHASE" }
            ]
        })
            .sort({ createdAt: -1 })
            .limit(5)
            .select("type amount diamondCount description createdAt status communicationDetails")
            .lean();

        // Calculate spending summary for current month
        const currentMonth = new Date();
        currentMonth.setDate(1);
        currentMonth.setHours(0, 0, 0, 0);

        const monthlySpending = await Transaction.aggregate([
            {
                $match: {
                    user: userId,
                    type: { $in: ["VIDEO_CALL", "AUDIO_CALL", "MESSAGING", "GIFT", "VIDEO_PURCHASE"] },
                    createdAt: { $gte: currentMonth }
                }
            },
            {
                $group: {
                    _id: "$type",
                    totalSpent: { $sum: "$diamondCount" },
                    transactionCount: { $sum: 1 }
                }
            }
        ]);

        // Format monthly spending
        const spendingSummary = {
            videoCalls: { spent: 0, count: 0 },
            audioCalls: { spent: 0, count: 0 },
            messaging: { spent: 0, count: 0 },
            gifts: { spent: 0, count: 0 },
            videoPurchases: { spent: 0, count: 0 },
            totalSpent: 0
        };

        monthlySpending.forEach(item => {
            const spent = item.totalSpent || 0;
            const count = item.transactionCount || 0;
            spendingSummary.totalSpent += spent;

            switch (item._id) {
                case 'VIDEO_CALL':
                    spendingSummary.videoCalls = { spent, count };
                    break;
                case 'AUDIO_CALL':
                    spendingSummary.audioCalls = { spent, count };
                    break;
                case 'MESSAGING':
                    spendingSummary.messaging = { spent, count };
                    break;
                case 'GIFT':
                    spendingSummary.gifts = { spent, count };
                    break;
                case 'VIDEO_PURCHASE':
                    spendingSummary.videoPurchases = { spent, count };
                    break;
            }
        });

        return res.status(200).json({
            status: 200,
            message: "Non-creator wallet retrieved successfully",
            data: {
                user: {
                    id: user._id,
                    username: user.username,
                    email: user.email,
                    profilePicture: user.profilePicture,
                    isStreamCreator: user.isStreamCreator
                },
                wallet: {
                    diamonds: user.wallet.diamonds || 0,
                    lastRechargeDate: user.wallet.lastRechargeDate,
                    lastUpdated: user.wallet.lastUpdated,
                    version: user.wallet.version || 0
                },
                walletStats,
                recentTransactions,
                monthlySpending: spendingSummary,
                retrievedAt: new Date()
            }
        });
    } catch (error) {
        console.error("Error retrieving non-creator wallet:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve non-creator wallet",
            error: error.message
        });
    }
};

// Purchase diamonds
const purchaseDiamonds = async (req, res) => {
    try {
        const userId = req.user._id;
        const { priceId, paymentReference } = req.body;

        if (!priceId || !paymentReference) {
            return res.status(400).json({
                status: 400,
                message: "Price package ID and payment reference are required"
            });
        }

        // Get price package
        const pricePackage = await Price.findById(priceId);
        if (!pricePackage) {
            return res.status(404).json({
                status: 404,
                message: "Price package not found"
            });
        }

        // Get user
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Update user wallet
        user.wallet.diamonds += pricePackage.diamondCount;
        user.wallet.lastRechargeDate = new Date();
        await user.save();

        // Create transaction record
        const transaction = await Transaction.create({
            type: "PURCHASE",
            user: userId,
            diamondCount: pricePackage.diamondCount,
            amount: pricePackage.price,
            currency: pricePackage.currency,
            paymentReference: paymentReference,
            status: "COMPLETED",
            description: `Purchased ${pricePackage.diamondCount} diamonds for ${pricePackage.price} ${pricePackage.currency}`
        });

        return res.status(200).json({
            status: 200,
            message: "Diamonds purchased successfully",
            data: {
                wallet: user.wallet,
                transaction: transaction
            }
        });
    } catch (error) {
        console.error("Error purchasing diamonds:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to purchase diamonds",
            error: error.message
        });
    }
};

// Send gift to creator during a stream
const sendGift = async (req, res) => {
    try {
        const senderId = req.user._id;
        const { giftId, recipientId, streamId } = req.body;

        if (!giftId || !recipientId || !streamId) {
            return res.status(400).json({
                status: 400,
                message: "Gift ID, recipient ID, and stream ID are required"
            });
        }

        // Start transaction
        const session = await mongoose.startSession();
        session.startTransaction();

        try {
            // Get gift
            const gift = await Gift.findById(giftId).session(session);
            if (!gift) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Gift not found"
                });
            }

            // Get sender
            const sender = await User.findById(senderId).session(session);
            if (!sender) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Sender not found"
                });
            }

            // Get recipient
            const recipient = await User.findById(recipientId).session(session);
            if (!recipient) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Recipient not found"
                });
            }

            // Check if recipient is a creator
            if (!recipient.isStreamCreator) {
                await session.abortTransaction();
                session.endSession();
                return res.status(400).json({
                    status: 400,
                    message: "Recipient is not a creator"
                });
            }

            // Get stream
            const Stream = mongoose.model('Stream');
            const stream = await Stream.findById(streamId).session(session);
            if (!stream) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Stream not found"
                });
            }

            // Check if the stream belongs to the recipient
            if (stream.user.toString() !== recipientId) {
                await session.abortTransaction();
                session.endSession();
                return res.status(400).json({
                    status: 400,
                    message: "The stream does not belong to the recipient"
                });
            }

            // Check if stream is online (commented out for now)
            /*
            if (!stream.isLive) {
            await session.abortTransaction();
            session.endSession();
            return res.status(400).json({
            status: 400,
            message: "Gifts can only be sent during live streams"
            });
            }
            */

            // Check if sender has enough diamonds
            const diamondCount = gift.diamonds.diamondCount;
            if (sender.wallet.diamonds < diamondCount) {
                await session.abortTransaction();
                session.endSession();
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds in wallet"
                });
            }

            // Update sender wallet
            sender.wallet.diamonds -= diamondCount;
            await sender.save({ session });

            // Ensure recipient has a creator wallet initialized
            if (!recipient.creatorWallet) {
                recipient.creatorWallet = {
                    diamonds: 0,
                    pendingDiamonds: 0,
                    totalEarned: 0
                };
                console.log(`Initialized creator wallet for user ${recipientId}`);
            }

            // Update recipient creator wallet
            recipient.creatorWallet.diamonds += diamondCount;
            recipient.creatorWallet.totalEarned += diamondCount;
            await recipient.save({ session });

            // Create transaction record
            const transaction = await Transaction.create([{
                type: "GIFT",
                user: senderId,
                recipient: recipientId,
                stream: streamId,
                gift: giftId,
                diamondCount: diamondCount,
                status: "COMPLETED",
                description: `Sent ${gift.name} gift worth ${diamondCount} diamonds to ${recipient.username} during stream`
            }], { session });

            await session.commitTransaction();
            session.endSession();

            return res.status(200).json({
                status: 200,
                message: "Gift sent successfully",
                data: {
                    senderWallet: sender.wallet,
                    transaction: transaction[0]
                }
            });
        } catch (error) {
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    } catch (error) {
        console.error("Error sending gift:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to send gift",
            error: error.message
        });
    }
};

// Purchase a video with diamonds
const purchaseVideo = async (req, res) => {
    try {
        const userId = req.user._id;
        const { videoId } = req.body;

        if (!videoId) {
            return res.status(400).json({
                status: 400,
                message: "Video ID is required"
            });
        }

        // Start transaction
        const session = await mongoose.startSession();
        session.startTransaction();

        try {
            // Get video
            const Video = mongoose.model('Video');
            const video = await Video.findById(videoId).session(session);
            if (!video) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Video not found"
                });
            }

            // Check if video is already purchased
            const VideoPurchase = mongoose.model('VideoPurchase');
            const existingPurchase = await VideoPurchase.findOne({
                user: userId,
                video: videoId
            }).session(session);

            if (existingPurchase) {
                await session.abortTransaction();
                session.endSession();
                return res.status(400).json({
                    status: 400,
                    message: "Video already purchased"
                });
            }

            // Get user
            const user = await User.findById(userId).session(session);
            if (!user) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "User not found"
                });
            }

            // Get video creator
            const creator = await User.findById(video.userId).session(session);
            if (!creator) {
                await session.abortTransaction();
                session.endSession();
                return res.status(404).json({
                    status: 404,
                    message: "Video creator not found"
                });
            }

            // Default video price (100 diamonds)
            const videoPriceDiamonds = video.priceDiamonds || 100;

            // Check if user has enough diamonds
            if (user.wallet.diamonds < videoPriceDiamonds) {
                await session.abortTransaction();
                session.endSession();
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds in wallet"
                });
            }

            // Update user wallet
            user.wallet.diamonds -= videoPriceDiamonds;
            await user.save({ session });

            // Ensure creator has a creator wallet initialized
            if (!creator.creatorWallet) {
                creator.creatorWallet = {
                    diamonds: 0,
                    pendingDiamonds: 0,
                    totalEarned: 0
                };
            }

            // Update creator wallet
            creator.creatorWallet.diamonds += videoPriceDiamonds;
            creator.creatorWallet.totalEarned += videoPriceDiamonds;
            await creator.save({ session });

            // Create video purchase record
            const purchase = await VideoPurchase.create([{
                user: userId,
                video: videoId,
                diamondsPaid: videoPriceDiamonds
            }], { session });

            // Record purchase in analytics for ranking calculation (outside transaction)
            try {
                // Use setImmediate to run after transaction commits
                setImmediate(async () => {
                    try {
                        await VideoAnalytics.recordPurchase(videoId, video.userId, videoPriceDiamonds);
                    } catch (analyticsError) {
                        console.error("Error recording video purchase analytics:", analyticsError);
                    }
                });
            } catch (error) {
                console.error("Error setting up analytics recording:", error);
            }

            // Create transaction record
            const transaction = await Transaction.create([{
                type: "VIDEO_PURCHASE",
                user: userId,
                recipient: video.userId,
                video: videoId,
                diamondCount: videoPriceDiamonds,
                status: "COMPLETED",
                description: `Purchased video "${video.title}" for ${videoPriceDiamonds} diamonds`
            }], { session });

            await session.commitTransaction();
            session.endSession();

            return res.status(200).json({
                status: 200,
                message: "Video purchased successfully",
                data: {
                    wallet: user.wallet,
                    purchase: purchase[0],
                    transaction: transaction[0]
                }
            });
        } catch (error) {
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    } catch (error) {
        console.error("Error purchasing video:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to purchase video",
            error: error.message
        });
    }
};

// Get user transactions
const getUserTransactions = async (req, res) => {
    try {
        const userId = req.user._id;
        const { type } = req.query;

        // Build query
        const query = { user: userId };
        if (type) {
            query.type = type;
        }

        // Get all transactions (no pagination)
        const transactions = await Transaction.find(query)
            .sort({ createdAt: -1 })
            .populate("gift", "name icon")
            .populate("recipient", "username profilePicture")
            .populate("video", "title thumbnail");

        return res.status(200).json({
            status: 200,
            message: "User transactions retrieved successfully",
            data: {
                transactions,
                total: transactions.length
            }
        });
    } catch (error) {
        console.error("Error retrieving user transactions:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve user transactions",
            error: error.message
        });
    }
};

// Get creator transactions (received gifts)
const getCreatorTransactions = async (req, res) => {
    try {
        const creatorId = req.user._id;

        // Get all transactions (no pagination)
        const transactions = await Transaction.find({
            recipient: creatorId,
            type: { $in: ["GIFT", "VIDEO_PURCHASE"] }
        })
            .sort({ createdAt: -1 })
            .populate("user", "username profilePicture")
            .populate("gift", "name icon")
            .populate("video", "title thumbnail");

        return res.status(200).json({
            status: 200,
            message: "Creator transactions retrieved successfully",
            data: {
                transactions,
                total: transactions.length
            }
        });
    } catch (error) {
        console.error("Error retrieving creator transactions:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve creator transactions",
            error: error.message
        });
    }
};

// Admin functions

// Adjust user wallet (admin only)
const adjustUserWallet = async (req, res) => {
    try {
        const { userId, diamondCount, adjustmentType, reason } = req.body;

        if (!userId || !diamondCount || !adjustmentType) {
            return res.status(400).json({
                status: 400,
                message: "User ID, diamond count, and adjustment type are required"
            });
        }

        // Get user
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Adjust wallet based on type
        if (adjustmentType === "ADD") {
            user.wallet.diamonds += parseInt(diamondCount);
        } else if (adjustmentType === "SUBTRACT") {
            if (user.wallet.diamonds < parseInt(diamondCount)) {
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds in user wallet"
                });
            }
            user.wallet.diamonds -= parseInt(diamondCount);
        } else {
            return res.status(400).json({
                status: 400,
                message: "Invalid adjustment type. Use ADD or SUBTRACT"
            });
        }

        await user.save();

        // Create transaction record
        const transaction = await Transaction.create({
            type: "ADMIN_ADJUSTMENT",
            user: userId,
            diamondCount: parseInt(diamondCount),
            status: "COMPLETED",
            description: reason || `Admin ${adjustmentType.toLowerCase()}ed ${diamondCount} diamonds`
        });

        return res.status(200).json({
            status: 200,
            message: "User wallet adjusted successfully",
            data: {
                wallet: user.wallet,
                transaction: transaction
            }
        });
    } catch (error) {
        console.error("Error adjusting user wallet:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to adjust user wallet",
            error: error.message
        });
    }
};

// Adjust creator wallet (admin only)
const adjustCreatorWallet = async (req, res) => {
    try {
        const { userId, diamondCount, adjustmentType, reason } = req.body;

        if (!userId || !diamondCount || !adjustmentType) {
            return res.status(400).json({
                status: 400,
                message: "User ID, diamond count, and adjustment type are required"
            });
        }

        // Get user
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Adjust wallet based on type
        if (adjustmentType === "ADD") {
            user.creatorWallet.diamonds += parseInt(diamondCount);
        } else if (adjustmentType === "SUBTRACT") {
            if (user.creatorWallet.diamonds < parseInt(diamondCount)) {
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds in creator wallet"
                });
            }
            user.creatorWallet.diamonds -= parseInt(diamondCount);
        } else {
            return res.status(400).json({
                status: 400,
                message: "Invalid adjustment type. Use ADD or SUBTRACT"
            });
        }

        await user.save();

        // Create transaction record
        const transaction = await Transaction.create({
            type: "ADMIN_ADJUSTMENT",
            user: userId,
            diamondCount: parseInt(diamondCount),
            status: "COMPLETED",
            description: reason || `Admin ${adjustmentType.toLowerCase()}ed ${diamondCount} diamonds from creator wallet`
        });

        return res.status(200).json({
            status: 200,
            message: "Creator wallet adjusted successfully",
            data: {
                creatorWallet: user.creatorWallet,
                transaction: transaction
            }
        });
    } catch (error) {
        console.error("Error adjusting creator wallet:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to adjust creator wallet",
            error: error.message
        });
    }
};

// Initialize creator wallet if needed
const initializeCreatorWallet = async (req, res) => {
    try {
        const userId = req.user._id;

        // Get user
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Check if user is a creator
        if (!user.isStreamCreator) {
            return res.status(400).json({
                status: 400,
                message: "User is not a creator"
            });
        }

        // Check if creator wallet is already initialized
        if (user.creatorWallet &&
            user.creatorWallet.diamonds !== undefined &&
            user.creatorWallet.pendingDiamonds !== undefined &&
            user.creatorWallet.totalEarned !== undefined) {
            return res.status(200).json({
                status: 200,
                message: "Creator wallet already initialized",
                data: {
                    creatorWallet: user.creatorWallet
                }
            });
        }

        // Initialize creator wallet
        user.creatorWallet = {
            diamonds: 0,
            pendingDiamonds: 0,
            totalEarned: 0
        };
        await user.save();

        return res.status(200).json({
            status: 200,
            message: "Creator wallet initialized successfully",
            data: {
                creatorWallet: user.creatorWallet
            }
        });
    } catch (error) {
        console.error("Error initializing creator wallet:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to initialize creator wallet",
            error: error.message
        });
    }
};

module.exports = {
    getUserWallet,
    getNonCreatorWallet,
    purchaseDiamonds,
    sendGift,
    purchaseVideo,
    getUserTransactions,
    getCreatorTransactions,
    adjustUserWallet,
    adjustCreatorWallet,
    initializeCreatorWallet
};