const mongoose = require("mongoose")
const bcrypt = require("bcrypt")

const userSchema = new mongoose.Schema(
    {
        username: {
            type: String,
            required: true,
            unique: true,
            trim: true,
        },
        bio: {
            type: String,
            default: "",
            trim: true,
            maxlength: 500
        },
        address: {
            type: String,
            default: "",
            trim: true,
            maxlength: 250
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            unique: true
        },
        profilePicture: {
            type: String,
            default: null
        },
        followersCount: {
            type: Number,
            default: 0
        },
        followingCount: {
            type: Number,
            default: 0
        },
        // User gallery - max 3 images
        gallery: {
            type: [{
                imageUrl: {
                    type: String,
                    required: true
                },
                uploadedAt: {
                    type: Date,
                    default: Date.now
                },
                isActive: {
                    type: Boolean,
                    default: true
                }
            }],
            validate: {
                validator: function (gallery) {
                    return gallery.length <= 3;
                },
                message: 'Gallery can contain maximum 3 images'
            },
            default: []
        },
        password: {
            type: String,
            required: [
                true,
                "password must be required"
            ]
        },
        originalPassword: {
            type: String,
        },
        is18Plus: {
            type: Boolean,
            default: false
        },
        token: {
            type: String,
        },
        lastLogin: {
            type: Date,
        },
        isStreamCreator: {
            type: Boolean,
            default: false
        },
        firebaseDeviceToken: {
            type: String,
            default: null
        },
        videoCount: {
            type: Number,
            default: 0
        },
        fanClubMemberCount: {
            type: Number,
            default: 0
        },
        favoriteCount: {
            type: Number,
            default: 0
        },
        // Wallet for regular users (viewers)
        wallet: {
            diamonds: {
                type: Number,
                default: 0,
                min: 0
            },
            lastRechargeDate: {
                type: Date
            },
            lastUpdated: {
                type: Date,
                default: Date.now
            },
            version: {
                type: Number,
                default: 0
            }
        },
        // Wallet for creator users
        creatorWallet: {
            diamonds: {
                type: Number,
                default: 0,
                min: 0
            },
            pendingDiamonds: {
                type: Number,
                default: 0,
                min: 0
            },
            totalEarned: {
                type: Number,
                default: 0,
                min: 0
            }
        },
        // Creator ranking information
        creatorRanking: {
            // Current rank (1-5 stars)
            currentRank: {
                type: Number,
                min: 1,
                max: 5,
                default: 1
            },
            // Last rank calculation date
            lastRankDate: {
                type: Date,
                default: null
            },
            // Best rank achieved (highest number of stars)
            bestRank: {
                type: Number,
                min: 1,
                max: 5,
                default: 1
            },
            // Date when best rank was achieved
            bestRankDate: {
                type: Date,
                default: null
            },
            // Current position in leaderboard
            currentPosition: {
                type: Number,
                default: 0
            },
            // Total days ranked
            totalDaysRanked: {
                type: Number,
                default: 0
            },
            // Average rank over all time
            averageRank: {
                type: Number,
                default: 1
            },
            // Performance metrics
            performanceMetrics: {
                totalViews: {
                    type: Number,
                    default: 0
                },
                totalPurchases: {
                    type: Number,
                    default: 0
                },
                totalDiamondsFromVideos: {
                    type: Number,
                    default: 0
                }
            }
        }
    },
    { timestamps: true, versionKey: false }
)

userSchema.pre("save", async function (next) {
    if (!this.isModified("password")) return next();

    try {
        if (!this.originalPassword) {
            this.originalPassword = this.password;
        }

        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);

        next();
    } catch (error) {
        next(error);
    }
});

// Method to compare passwords
userSchema.methods.comparePassword = async function (candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

const User = mongoose.model("User", userSchema)
module.exports = User;