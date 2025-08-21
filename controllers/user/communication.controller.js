const User = require("../../Models/auth/user/user.model");
const Transaction = require("../../Models/transaction/transaction.model");
const DiamondCharges = require("../../Models/admin/diamond-charges.model");
const mongoose = require("mongoose");

// Constants for edge case handling
const MAX_CALL_DURATION = 86400; // 24 hours in seconds
const MIN_CALL_DURATION = 1; // 1 second minimum
const MAX_RETRY_ATTEMPTS = 3;
const TRANSACTION_TIMEOUT = 30000; // 30 seconds

/**
 * Enhanced error handler with proper cleanup
 */
const handleTransactionError = async (session, error, context) => {
    try {
        if (session.inTransaction()) {
            await session.abortTransaction();
        }
    } catch (abortError) {
        console.error(`Error aborting transaction in ${context}:`, abortError);
    } finally {
        session.endSession();
    }

    console.error(`Transaction error in ${context}:`, error);
    return error;
};

/**
 * Validate user wallet state with retry mechanism
 */
const validateAndLockUserWallet = async (userId, requiredAmount, session, retryCount = 0) => {
    try {
        // Use findOneAndUpdate with optimistic locking
        const user = await User.findOneAndUpdate(
            {
                _id: userId,
                'wallet.diamonds': { $gte: requiredAmount }
            },
            {
                $inc: {
                    'wallet.diamonds': -requiredAmount,
                    'wallet.version': 1
                },
                $set: { 'wallet.lastUpdated': new Date() }
            },
            {
                new: true,
                session,
                runValidators: true
            }
        );

        if (!user) {
            // Check if user exists but has insufficient funds
            const existingUser = await User.findById(userId).session(session);
            if (!existingUser) {
                throw new Error('USER_NOT_FOUND');
            }

            if (existingUser.wallet.diamonds < requiredAmount) {
                throw new Error('INSUFFICIENT_DIAMONDS');
            }

            // Concurrent modification detected, retry
            if (retryCount < MAX_RETRY_ATTEMPTS) {
                console.log(`Wallet lock retry ${retryCount + 1} for user ${userId}`);
                await new Promise(resolve => setTimeout(resolve, 100 * (retryCount + 1))); // Exponential backoff
                return validateAndLockUserWallet(userId, requiredAmount, session, retryCount + 1);
            }

            throw new Error('WALLET_LOCK_FAILED');
        }

        return user;
    } catch (error) {
        if (error.message === 'USER_NOT_FOUND' ||
            error.message === 'INSUFFICIENT_DIAMONDS' ||
            error.message === 'WALLET_LOCK_FAILED') {
            throw error;
        }

        // Handle MongoDB errors
        if (error.name === 'VersionError' && retryCount < MAX_RETRY_ATTEMPTS) {
            console.log(`Version conflict retry ${retryCount + 1} for user ${userId}`);
            await new Promise(resolve => setTimeout(resolve, 50 * (retryCount + 1)));
            return validateAndLockUserWallet(userId, requiredAmount, session, retryCount + 1);
        }

        throw new Error(`WALLET_UPDATE_ERROR: ${error.message}`);
    }
};

/**
 * Enhanced deduct diamonds for video call with comprehensive edge case handling
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
// const deductDiamondsForVideoCall = async (req, res) => {
//     let session = null;
//     const startTime = Date.now();

//     try {
//         // Input validation with comprehensive checks
//         const { durationInSeconds, callId, metadata, viewerUserId } = req.body;
//         const userId = viewerUserId;

//         // Enhanced duration validation
//         if (!durationInSeconds || isNaN(durationInSeconds)) {
//             return res.status(400).json({
//                 status: 400,
//                 message: "Valid duration in seconds is required",
//                 code: "INVALID_DURATION"
//             });
//         }

//         const duration = parseInt(durationInSeconds);
//         if (duration < MIN_CALL_DURATION || duration > MAX_CALL_DURATION) {
//             return res.status(400).json({
//                 status: 400,
//                 message: `Duration must be between ${MIN_CALL_DURATION} and ${MAX_CALL_DURATION} seconds`,
//                 code: "DURATION_OUT_OF_RANGE"
//             });
//         }

//         // Check for duplicate transaction (idempotency)
//         if (callId) {
//             const existingTransaction = await Transaction.findOne({
//                 user: userId,
//                 type: "VIDEO_CALL",
//                 "communicationDetails.callId": callId
//             });

//             if (existingTransaction) {
//                 return res.status(200).json({
//                     status: 200,
//                     message: "Transaction already processed (idempotent)",
//                     data: {
//                         transaction: existingTransaction,
//                         isIdempotent: true
//                     }
//                 });
//             }
//         }

//         // Start session with timeout
//         session = await mongoose.startSession();
//         session.startTransaction({
//             readConcern: { level: "snapshot" },
//             writeConcern: { w: "majority", j: true },
//             maxTimeMS: TRANSACTION_TIMEOUT
//         });

//         // Get charges with caching and validation
//         let chargeCalculation;
//         try {
//             chargeCalculation = await DiamondCharges.calculateCallCharges("videoCall", duration);
//         } catch (chargeError) {
//             await handleTransactionError(session, chargeError, "video call charges calculation");

//             if (chargeError.message.includes("No active charges found")) {
//                 return res.status(503).json({
//                     status: 503,
//                     message: "Video call service temporarily unavailable. Charges not configured.",
//                     code: "SERVICE_UNAVAILABLE"
//                 });
//             }

//             return res.status(500).json({
//                 status: 500,
//                 message: "Failed to calculate charges",
//                 code: "CHARGE_CALCULATION_ERROR"
//             });
//         }

//         // Validate and deduct diamonds with optimistic locking
//         let updatedUser;
//         try {
//             updatedUser = await validateAndLockUserWallet(
//                 userId,
//                 chargeCalculation.totalCharges,
//                 session
//             );
//         } catch (walletError) {
//             await handleTransactionError(session, walletError, "video call wallet validation");

//             if (walletError.message === 'USER_NOT_FOUND') {
//                 return res.status(404).json({
//                     status: 404,
//                     message: "User account not found",
//                     code: "USER_NOT_FOUND"
//                 });
//             }

//             if (walletError.message === 'INSUFFICIENT_DIAMONDS') {
//                 // Get current balance for detailed response
//                 const currentUser = await User.findById(userId).select('wallet.diamonds');
//                 return res.status(400).json({
//                     status: 400,
//                     message: "Insufficient diamonds for video call",
//                     code: "INSUFFICIENT_DIAMONDS",
//                     data: {
//                         required: chargeCalculation.totalCharges,
//                         available: currentUser?.wallet?.diamonds || 0,
//                         shortfall: chargeCalculation.totalCharges - (currentUser?.wallet?.diamonds || 0),
//                         chargeDetails: chargeCalculation
//                     }
//                 });
//             }

//             if (walletError.message === 'WALLET_LOCK_FAILED') {
//                 return res.status(409).json({
//                     status: 409,
//                     message: "Wallet is busy. Please try again in a moment.",
//                     code: "WALLET_BUSY"
//                 });
//             }

//             return res.status(500).json({
//                 status: 500,
//                 message: "Wallet update failed",
//                 code: "WALLET_UPDATE_ERROR"
//             });
//         }

//         // Create comprehensive transaction record
//         const transactionData = {
//             user: userId,
//             type: "VIDEO_CALL",
//             amount: chargeCalculation.totalCharges,
//             diamondCount: chargeCalculation.totalCharges,
//             walletType: "viewer",
//             status: "COMPLETED",
//             description: `Video call charges for ${duration} seconds`,
//             communicationDetails: {
//                 durationInSeconds: duration,
//                 timeUnit: chargeCalculation.timeUnit,
//                 timeUnits: chargeCalculation.timeUnits,
//                 chargesPerUnit: chargeCalculation.chargesPerUnit,
//                 serviceType: "videoCall",
//                 callId: callId || null,
//                 metadata: metadata || null,
//                 processedAt: new Date(),
//                 processingTimeMs: Date.now() - startTime
//             }
//         };

//         let transaction;
//         try {
//             const transactions = await Transaction.create([transactionData], { session });
//             transaction = transactions[0];
//         } catch (transactionError) {
//             await handleTransactionError(session, transactionError, "video call transaction creation");
//             return res.status(500).json({
//                 status: 500,
//                 message: "Failed to record transaction",
//                 code: "TRANSACTION_CREATION_ERROR"
//             });
//         }

//         // Commit transaction with retry mechanism
//         try {
//             await session.commitTransaction();
//         } catch (commitError) {
//             await handleTransactionError(session, commitError, "video call transaction commit");
//             return res.status(500).json({
//                 status: 500,
//                 message: "Transaction commit failed. Please check your wallet balance.",
//                 code: "TRANSACTION_COMMIT_ERROR"
//             });
//         }

//         // Success response with comprehensive data
//         return res.status(200).json({
//             status: 200,
//             message: "Diamonds deducted successfully for video call",
//             data: {
//                 transaction: {
//                     id: transaction._id,
//                     amount: transaction.amount,
//                     status: transaction.status,
//                     createdAt: transaction.createdAt,
//                     communicationDetails: transaction.communicationDetails
//                 },
//                 chargeDetails: chargeCalculation,
//                 wallet: {
//                     previousBalance: updatedUser.wallet.diamonds + chargeCalculation.totalCharges,
//                     deductedAmount: chargeCalculation.totalCharges,
//                     currentBalance: updatedUser.wallet.diamonds,
//                     lastUpdated: updatedUser.wallet.lastUpdated,
//                     version: updatedUser.wallet.version
//                 },
//                 processingTime: Date.now() - startTime
//             }
//         });

//     } catch (error) {
//         if (session) {
//             await handleTransactionError(session, error, "video call general error");
//         }

//         console.error("Unexpected error in video call charging:", error);
//         return res.status(500).json({
//             status: 500,
//             message: "An unexpected error occurred while processing video call charges",
//             code: "UNEXPECTED_ERROR",
//             error: process.env.NODE_ENV === 'development' ? error.message : undefined
//         });
//     }
// };


const deductDiamondsForVideoCall = async (req, res) => {
    let session = null;
    const startTime = Date.now();

    try {
        // Get userId from params instead of token
        const { userId } = req.params;
        const { durationInSeconds, callId, metadata } = req.body;

        // Validate userId
        if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Valid user ID is required",
                code: "INVALID_USER_ID"
            });
        }

        // Enhanced duration validation
        if (!durationInSeconds || isNaN(durationInSeconds)) {
            return res.status(400).json({
                status: 400,
                message: "Valid duration in seconds is required",
                code: "INVALID_DURATION"
            });
        }

        const duration = parseInt(durationInSeconds);
        if (duration < MIN_CALL_DURATION || duration > MAX_CALL_DURATION) {
            return res.status(400).json({
                status: 400,
                message: `Duration must be between ${MIN_CALL_DURATION} and ${MAX_CALL_DURATION} seconds`,
                code: "DURATION_OUT_OF_RANGE"
            });
        }

        // Verify user exists before proceeding
        const userExists = await User.findById(userId);
        if (!userExists) {
            return res.status(404).json({
                status: 404,
                message: "User not found",
                code: "USER_NOT_FOUND"
            });
        }

        // Check for duplicate transaction (idempotency)
        if (callId) {
            const existingTransaction = await Transaction.findOne({
                user: userId,
                type: "VIDEO_CALL",
                "communicationDetails.callId": callId
            });

            if (existingTransaction) {
                return res.status(200).json({
                    status: 200,
                    message: "Transaction already processed (idempotent)",
                    data: {
                        transaction: existingTransaction,
                        isIdempotent: true
                    }
                });
            }
        }

        // Start session with timeout
        session = await mongoose.startSession();
        session.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority", j: true },
            maxTimeMS: TRANSACTION_TIMEOUT
        });

        // Get charges with validation
        let chargeCalculation;
        try {
            chargeCalculation = await DiamondCharges.calculateCallCharges("videoCall", duration);
        } catch (chargeError) {
            await handleTransactionError(session, chargeError, "video call charges calculation");
            return res.status(500).json({
                status: 500,
                message: "Failed to calculate charges",
                code: "CHARGE_CALCULATION_ERROR"
            });
        }

        // Validate and deduct diamonds with optimistic locking
        let updatedUser;
        try {
            updatedUser = await validateAndLockUserWallet(
                userId,
                chargeCalculation.totalCharges,
                session
            );
        } catch (walletError) {
            await handleTransactionError(session, walletError, "video call wallet validation");

            if (walletError.message === 'INSUFFICIENT_DIAMONDS') {
                const currentUser = await User.findById(userId).select('wallet.diamonds');
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds for video call",
                    code: "INSUFFICIENT_DIAMONDS",
                    data: {
                        required: chargeCalculation.totalCharges,
                        available: currentUser?.wallet?.diamonds || 0,
                        shortfall: chargeCalculation.totalCharges - (currentUser?.wallet?.diamonds || 0),
                        chargeDetails: chargeCalculation
                    }
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Wallet update failed",
                code: "WALLET_UPDATE_ERROR"
            });
        }

        // Create transaction record
        const transactionData = {
            user: userId,
            type: "VIDEO_CALL",
            amount: chargeCalculation.totalCharges,
            diamondCount: chargeCalculation.totalCharges,
            walletType: "viewer",
            status: "COMPLETED",
            description: `Video call charges for ${duration} seconds`,
            communicationDetails: {
                durationInSeconds: duration,
                timeUnit: chargeCalculation.timeUnit,
                timeUnits: chargeCalculation.timeUnits,
                chargesPerUnit: chargeCalculation.chargesPerUnit,
                serviceType: "videoCall",
                callId: callId || null,
                metadata: metadata || null,
                processedAt: new Date(),
                processingTimeMs: Date.now() - startTime
            }
        };

        let transaction;
        try {
            const transactions = await Transaction.create([transactionData], { session });
            transaction = transactions[0];
        } catch (transactionError) {
            await handleTransactionError(session, transactionError, "video call transaction creation");
            return res.status(500).json({
                status: 500,
                message: "Failed to record transaction",
                code: "TRANSACTION_CREATION_ERROR"
            });
        }

        // Commit transaction
        try {
            await session.commitTransaction();
        } catch (commitError) {
            await handleTransactionError(session, commitError, "video call transaction commit");
            return res.status(500).json({
                status: 500,
                message: "Transaction commit failed",
                code: "TRANSACTION_COMMIT_ERROR"
            });
        }

        return res.status(200).json({
            status: 200,
            message: "Diamonds deducted successfully for video call",
            data: {
                transaction: {
                    id: transaction._id,
                    amount: transaction.amount,
                    status: transaction.status,
                    createdAt: transaction.createdAt,
                    communicationDetails: transaction.communicationDetails
                },
                chargeDetails: chargeCalculation,
                wallet: {
                    previousBalance: updatedUser.wallet.diamonds + chargeCalculation.totalCharges,
                    deductedAmount: chargeCalculation.totalCharges,
                    currentBalance: updatedUser.wallet.diamonds,
                    lastUpdated: updatedUser.wallet.lastUpdated
                },
                processingTime: Date.now() - startTime
            }
        });

    } catch (error) {
        if (session) {
            await handleTransactionError(session, error, "video call general error");
        }

        console.error("Unexpected error in video call charging:", error);
        return res.status(500).json({
            status: 500,
            message: "An unexpected error occurred",
            code: "UNEXPECTED_ERROR",
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
};
/**
 * Enhanced deduct diamonds for audio call with comprehensive edge case handling
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const deductDiamondsForAudioCall = async (req, res) => {
    let session = null;
    const startTime = Date.now();

    try {
        const { userId } = req.params;
        const { durationInSeconds, callId, metadata } = req.body;

        // Validate userId
        if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Valid user ID is required",
                code: "INVALID_USER_ID"
            });
        }

        // Enhanced duration validation
        if (!durationInSeconds || isNaN(durationInSeconds)) {
            return res.status(400).json({
                status: 400,
                message: "Valid duration in seconds is required",
                code: "INVALID_DURATION"
            });
        }

        const duration = parseInt(durationInSeconds);
        if (duration < MIN_CALL_DURATION || duration > MAX_CALL_DURATION) {
            return res.status(400).json({
                status: 400,
                message: `Duration must be between ${MIN_CALL_DURATION} and ${MAX_CALL_DURATION} seconds`,
                code: "DURATION_OUT_OF_RANGE"
            });
        }

        // Check for duplicate transaction (idempotency)
        if (callId) {
            const existingTransaction = await Transaction.findOne({
                user: userId,
                type: "AUDIO_CALL",
                "communicationDetails.callId": callId
            });

            if (existingTransaction) {
                return res.status(200).json({
                    status: 200,
                    message: "Transaction already processed (idempotent)",
                    data: {
                        transaction: existingTransaction,
                        isIdempotent: true
                    }
                });
            }
        }

        // Start session with timeout
        session = await mongoose.startSession();
        session.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority", j: true },
            maxTimeMS: TRANSACTION_TIMEOUT
        });

        // Get charges with validation
        let chargeCalculation;
        try {
            chargeCalculation = await DiamondCharges.calculateCallCharges("audioCall", duration);
        } catch (chargeError) {
            await handleTransactionError(session, chargeError, "audio call charges calculation");

            if (chargeError.message.includes("No active charges found")) {
                return res.status(503).json({
                    status: 503,
                    message: "Audio call service temporarily unavailable. Charges not configured.",
                    code: "SERVICE_UNAVAILABLE"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Failed to calculate charges",
                code: "CHARGE_CALCULATION_ERROR"
            });
        }

        // Validate and deduct diamonds with optimistic locking
        let updatedUser;
        try {
            updatedUser = await validateAndLockUserWallet(
                userId,
                chargeCalculation.totalCharges,
                session
            );
        } catch (walletError) {
            await handleTransactionError(session, walletError, "audio call wallet validation");

            if (walletError.message === 'USER_NOT_FOUND') {
                return res.status(404).json({
                    status: 404,
                    message: "User account not found",
                    code: "USER_NOT_FOUND"
                });
            }

            if (walletError.message === 'INSUFFICIENT_DIAMONDS') {
                const currentUser = await User.findById(userId).select('wallet.diamonds');
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds for audio call",
                    code: "INSUFFICIENT_DIAMONDS",
                    data: {
                        required: chargeCalculation.totalCharges,
                        available: currentUser?.wallet?.diamonds || 0,
                        shortfall: chargeCalculation.totalCharges - (currentUser?.wallet?.diamonds || 0),
                        chargeDetails: chargeCalculation
                    }
                });
            }

            if (walletError.message === 'WALLET_LOCK_FAILED') {
                return res.status(409).json({
                    status: 409,
                    message: "Wallet is busy. Please try again in a moment.",
                    code: "WALLET_BUSY"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Wallet update failed",
                code: "WALLET_UPDATE_ERROR"
            });
        }

        // Create comprehensive transaction record
        const transactionData = {
            user: userId,
            type: "AUDIO_CALL",
            amount: chargeCalculation.totalCharges,
            diamondCount: chargeCalculation.totalCharges,
            walletType: "viewer",
            status: "COMPLETED",
            description: `Audio call charges for ${duration} seconds`,
            communicationDetails: {
                durationInSeconds: duration,
                timeUnit: chargeCalculation.timeUnit,
                timeUnits: chargeCalculation.timeUnits,
                chargesPerUnit: chargeCalculation.chargesPerUnit,
                serviceType: "audioCall",
                callId: callId || null,
                metadata: metadata || null,
                processedAt: new Date(),
                processingTimeMs: Date.now() - startTime
            }
        };

        let transaction;
        try {
            const transactions = await Transaction.create([transactionData], { session });
            transaction = transactions[0];
        } catch (transactionError) {
            await handleTransactionError(session, transactionError, "audio call transaction creation");
            return res.status(500).json({
                status: 500,
                message: "Failed to record transaction",
                code: "TRANSACTION_CREATION_ERROR"
            });
        }

        // Commit transaction
        try {
            await session.commitTransaction();
        } catch (commitError) {
            await handleTransactionError(session, commitError, "audio call transaction commit");
            return res.status(500).json({
                status: 500,
                message: "Transaction commit failed. Please check your wallet balance.",
                code: "TRANSACTION_COMMIT_ERROR"
            });
        }

        // Success response
        return res.status(200).json({
            status: 200,
            message: "Diamonds deducted successfully for audio call",
            data: {
                transaction: {
                    id: transaction._id,
                    amount: transaction.amount,
                    status: transaction.status,
                    createdAt: transaction.createdAt,
                    communicationDetails: transaction.communicationDetails
                },
                chargeDetails: chargeCalculation,
                wallet: {
                    previousBalance: updatedUser.wallet.diamonds + chargeCalculation.totalCharges,
                    deductedAmount: chargeCalculation.totalCharges,
                    currentBalance: updatedUser.wallet.diamonds,
                    lastUpdated: updatedUser.wallet.lastUpdated,
                    version: updatedUser.wallet.version
                },
                processingTime: Date.now() - startTime
            }
        });

    } catch (error) {
        if (session) {
            await handleTransactionError(session, error, "audio call general error");
        }

        console.error("Unexpected error in audio call charging:", error);
        return res.status(500).json({
            status: 500,
            message: "An unexpected error occurred while processing audio call charges",
            code: "UNEXPECTED_ERROR",
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
};

/**
 * Enhanced deduct diamonds for messaging with comprehensive edge case handling
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const deductDiamondsForMessaging = async (req, res) => {
    let session = null;
    const startTime = Date.now();

    try {
        const userId = req.user._id;
        const { messageContent, messageId, recipientId, metadata } = req.body;

        // Validate message content if provided
        if (messageContent && typeof messageContent === 'string') {
            if (messageContent.length > 10000) { // 10KB limit
                return res.status(400).json({
                    status: 400,
                    message: "Message content too long (max 10,000 characters)",
                    code: "MESSAGE_TOO_LONG"
                });
            }
        }

        // Check for duplicate transaction (idempotency)
        if (messageId) {
            const existingTransaction = await Transaction.findOne({
                user: userId,
                type: "MESSAGING",
                "communicationDetails.messageId": messageId
            });

            if (existingTransaction) {
                return res.status(200).json({
                    status: 200,
                    message: "Message charge already processed (idempotent)",
                    data: {
                        transaction: existingTransaction,
                        isIdempotent: true
                    }
                });
            }
        }

        // Start session with timeout
        session = await mongoose.startSession();
        session.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority", j: true },
            maxTimeMS: TRANSACTION_TIMEOUT
        });

        // Get messaging charges
        let messagingCharges;
        try {
            messagingCharges = await DiamondCharges.getMessagingCharges();
        } catch (chargeError) {
            await handleTransactionError(session, chargeError, "messaging charges retrieval");

            if (chargeError.message.includes("No active charges found")) {
                return res.status(503).json({
                    status: 503,
                    message: "Messaging service temporarily unavailable. Charges not configured.",
                    code: "SERVICE_UNAVAILABLE"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Failed to get messaging charges",
                code: "CHARGE_RETRIEVAL_ERROR"
            });
        }

        // Validate and deduct diamonds with optimistic locking
        let updatedUser;
        try {
            updatedUser = await validateAndLockUserWallet(
                userId,
                messagingCharges,
                session
            );
        } catch (walletError) {
            await handleTransactionError(session, walletError, "messaging wallet validation");

            if (walletError.message === 'USER_NOT_FOUND') {
                return res.status(404).json({
                    status: 404,
                    message: "User account not found",
                    code: "USER_NOT_FOUND"
                });
            }

            if (walletError.message === 'INSUFFICIENT_DIAMONDS') {
                const currentUser = await User.findById(userId).select('wallet.diamonds');
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds for messaging",
                    code: "INSUFFICIENT_DIAMONDS",
                    data: {
                        required: messagingCharges,
                        available: currentUser?.wallet?.diamonds || 0,
                        shortfall: messagingCharges - (currentUser?.wallet?.diamonds || 0),
                        chargesPerMessage: messagingCharges
                    }
                });
            }

            if (walletError.message === 'WALLET_LOCK_FAILED') {
                return res.status(409).json({
                    status: 409,
                    message: "Wallet is busy. Please try again in a moment.",
                    code: "WALLET_BUSY"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Wallet update failed",
                code: "WALLET_UPDATE_ERROR"
            });
        }

        // Create comprehensive transaction record
        const transactionData = {
            user: userId,
            type: "MESSAGING",
            amount: messagingCharges,
            diamondCount: messagingCharges,
            walletType: "viewer",
            status: "COMPLETED",
            description: "Message sending charges",
            communicationDetails: {
                durationInSeconds: null,
                timeUnit: 1,
                timeUnits: 1,
                chargesPerUnit: messagingCharges,
                serviceType: "messaging",
                messageId: messageId || null,
                recipientId: recipientId || null,
                messageLength: messageContent ? messageContent.length : null,
                metadata: metadata || null,
                processedAt: new Date(),
                processingTimeMs: Date.now() - startTime
            }
        };

        let transaction;
        try {
            const transactions = await Transaction.create([transactionData], { session });
            transaction = transactions[0];
        } catch (transactionError) {
            await handleTransactionError(session, transactionError, "messaging transaction creation");
            return res.status(500).json({
                status: 500,
                message: "Failed to record transaction",
                code: "TRANSACTION_CREATION_ERROR"
            });
        }

        // Commit transaction
        try {
            await session.commitTransaction();
        } catch (commitError) {
            await handleTransactionError(session, commitError, "messaging transaction commit");
            return res.status(500).json({
                status: 500,
                message: "Transaction commit failed. Please check your wallet balance.",
                code: "TRANSACTION_COMMIT_ERROR"
            });
        }

        // Success response
        return res.status(200).json({
            status: 200,
            message: "Diamonds deducted successfully for messaging",
            data: {
                transaction: {
                    id: transaction._id,
                    amount: transaction.amount,
                    status: transaction.status,
                    createdAt: transaction.createdAt,
                    communicationDetails: transaction.communicationDetails
                },
                wallet: {
                    previousBalance: updatedUser.wallet.diamonds + messagingCharges,
                    deductedAmount: messagingCharges,
                    currentBalance: updatedUser.wallet.diamonds,
                    lastUpdated: updatedUser.wallet.lastUpdated,
                    version: updatedUser.wallet.version
                },
                chargesPerMessage: messagingCharges,
                processingTime: Date.now() - startTime
            }
        });

    } catch (error) {
        if (session) {
            await handleTransactionError(session, error, "messaging general error");
        }

        console.error("Unexpected error in messaging charging:", error);
        return res.status(500).json({
            status: 500,
            message: "An unexpected error occurred while processing message charges",
            code: "UNEXPECTED_ERROR",
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
};

/**
 * Get current communication charges for user reference
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getCommunicationCharges = async (req, res) => {
    try {
        const charges = await DiamondCharges.find({ isActive: true })
            .select("for charges timeUnit description")
            .sort({ for: 1 });

        const formattedCharges = charges.reduce((acc, charge) => {
            acc[charge.for] = {
                charges: charge.charges,
                timeUnit: charge.timeUnit,
                description: charge.description
            };
            return acc;
        }, {});

        return res.status(200).json({
            status: 200,
            message: "Communication charges retrieved successfully",
            data: formattedCharges
        });
    } catch (error) {
        console.error("Error retrieving communication charges:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve communication charges",
            error: error.message
        });
    }
};
/**
 * Enhanced deduct diamonds for live stream viewing with comprehensive edge case handling
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const deductDiamondsForLiveStream = async (req, res) => {
    let session = null;
    const startTime = Date.now();

    try {
        // Input validation with comprehensive checks
        const { durationInSeconds, streamId, streamKey, metadata } = req.body;
        const userId = req.user._id;

        // Enhanced duration validation
        if (!durationInSeconds || isNaN(durationInSeconds)) {
            return res.status(400).json({
                status: 400,
                message: "Valid duration in seconds is required",
                code: "INVALID_DURATION"
            });
        }

        const duration = parseInt(durationInSeconds);
        if (duration < MIN_CALL_DURATION || duration > MAX_CALL_DURATION) {
            return res.status(400).json({
                status: 400,
                message: `Duration must be between ${MIN_CALL_DURATION} and ${MAX_CALL_DURATION} seconds`,
                code: "DURATION_OUT_OF_RANGE"
            });
        }

        // Check for duplicate transaction (idempotency)
        if (streamId) {
            const existingTransaction = await Transaction.findOne({
                user: userId,
                type: "LIVE_STREAM",
                "communicationDetails.streamId": streamId
            });

            if (existingTransaction) {
                return res.status(200).json({
                    status: 200,
                    message: "Transaction already processed (idempotent)",
                    data: {
                        transaction: existingTransaction,
                        isIdempotent: true
                    }
                });
            }
        }

        // Start session with timeout
        session = await mongoose.startSession();
        session.startTransaction({
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority", j: true },
            maxTimeMS: TRANSACTION_TIMEOUT
        });

        // Get charges with validation
        let chargeCalculation;
        try {
            chargeCalculation = await DiamondCharges.calculateCallCharges("liveStream", duration);
        } catch (chargeError) {
            await handleTransactionError(session, chargeError, "live stream charges calculation");

            if (chargeError.message.includes("No active charges found")) {
                return res.status(503).json({
                    status: 503,
                    message: "Live stream service temporarily unavailable. Charges not configured.",
                    code: "SERVICE_UNAVAILABLE"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Failed to calculate charges",
                code: "CHARGE_CALCULATION_ERROR"
            });
        }

        // Validate and deduct diamonds with optimistic locking
        let updatedUser;
        try {
            updatedUser = await validateAndLockUserWallet(
                userId,
                chargeCalculation.totalCharges,
                session
            );
        } catch (walletError) {
            await handleTransactionError(session, walletError, "live stream wallet validation");

            if (walletError.message === 'USER_NOT_FOUND') {
                return res.status(404).json({
                    status: 404,
                    message: "User account not found",
                    code: "USER_NOT_FOUND"
                });
            }

            if (walletError.message === 'INSUFFICIENT_DIAMONDS') {
                const currentUser = await User.findById(userId).select('wallet.diamonds');
                return res.status(400).json({
                    status: 400,
                    message: "Insufficient diamonds for live stream viewing",
                    code: "INSUFFICIENT_DIAMONDS",
                    data: {
                        required: chargeCalculation.totalCharges,
                        available: currentUser?.wallet?.diamonds || 0,
                        shortfall: chargeCalculation.totalCharges - (currentUser?.wallet?.diamonds || 0),
                        chargeDetails: chargeCalculation
                    }
                });
            }

            if (walletError.message === 'WALLET_LOCK_FAILED') {
                return res.status(409).json({
                    status: 409,
                    message: "Wallet is busy. Please try again in a moment.",
                    code: "WALLET_BUSY"
                });
            }

            return res.status(500).json({
                status: 500,
                message: "Wallet update failed",
                code: "WALLET_UPDATE_ERROR"
            });
        }

        // Create comprehensive transaction record
        const transactionData = {
            user: userId,
            type: "LIVE_STREAM",
            amount: chargeCalculation.totalCharges,
            diamondCount: chargeCalculation.totalCharges,
            walletType: "viewer",
            status: "COMPLETED",
            description: `Live stream viewing charges for ${duration} seconds`,
            communicationDetails: {
                durationInSeconds: duration,
                timeUnit: chargeCalculation.timeUnit,
                timeUnits: chargeCalculation.timeUnits,
                chargesPerUnit: chargeCalculation.chargesPerUnit,
                serviceType: "liveStream",
                streamId: streamId || null,
                streamKey: streamKey || null,
                metadata: metadata || null,
                processedAt: new Date(),
                processingTimeMs: Date.now() - startTime
            }
        };

        let transaction;
        try {
            const transactions = await Transaction.create([transactionData], { session });
            transaction = transactions[0];
        } catch (transactionError) {
            await handleTransactionError(session, transactionError, "live stream transaction creation");
            return res.status(500).json({
                status: 500,
                message: "Failed to record transaction",
                code: "TRANSACTION_CREATION_ERROR"
            });
        }

        // Commit transaction
        try {
            await session.commitTransaction();
        } catch (commitError) {
            await handleTransactionError(session, commitError, "live stream transaction commit");
            return res.status(500).json({
                status: 500,
                message: "Transaction commit failed. Please check your wallet balance.",
                code: "TRANSACTION_COMMIT_ERROR"
            });
        }

        // Success response
        return res.status(200).json({
            status: 200,
            message: "Diamonds deducted successfully for live stream viewing",
            data: {
                transaction: {
                    id: transaction._id,
                    amount: transaction.amount,
                    status: transaction.status,
                    createdAt: transaction.createdAt,
                    communicationDetails: transaction.communicationDetails
                },
                chargeDetails: chargeCalculation,
                wallet: {
                    previousBalance: updatedUser.wallet.diamonds + chargeCalculation.totalCharges,
                    deductedAmount: chargeCalculation.totalCharges,
                    currentBalance: updatedUser.wallet.diamonds,
                    lastUpdated: updatedUser.wallet.lastUpdated,
                    version: updatedUser.wallet.version
                },
                processingTime: Date.now() - startTime
            }
        });

    } catch (error) {
        if (session) {
            await handleTransactionError(session, error, "live stream general error");
        }

        console.error("Unexpected error in live stream charging:", error);
        return res.status(500).json({
            status: 500,
            message: "An unexpected error occurred while processing live stream charges",
            code: "UNEXPECTED_ERROR",
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
};


module.exports = {
    deductDiamondsForVideoCall,
    deductDiamondsForAudioCall,
    deductDiamondsForMessaging,
    deductDiamondsForLiveStream,
    getCommunicationCharges
};
