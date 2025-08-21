const mongoose = require("mongoose");

const diamondChargesSchema = new mongoose.Schema({
    for: {
        type: String,
        required: true,
        enum: ["videoCall", "audioCall", "messaging", "liveStream"], // Updated to include liveStream
        unique: true
    },
    charges: {
        type: Number,
        required: true,
        min: 0
    },
    timeUnit: {
        type: Number,
        default: 60, // Default to 60 seconds for time-based services
        min: 1,
        validate: {
            validator: function(value) {
                // timeUnit is only required for time-based services
                if (["videoCall", "audioCall", "liveStream"].includes(this.for)) {
                    return value && value > 0;
                }
                return true;
            },
            message: "Time unit must be a positive number for call services and live stream"
        }
    },
    description: {
        type: String,
        required: true,
        trim: true
    },
    isActive: {
        type: Boolean,
        default: true
    },
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Admin",
        required: true
    }
}, {
    timestamps: true
});

// Index for better performance
diamondChargesSchema.index({ for: 1, isActive: 1 });

// Static method to calculate charges for time-based services (videoCall, audioCall, liveStream)
diamondChargesSchema.statics.calculateCallCharges = async function(serviceType, duration) {
    try {
        const charges = await this.findOne({ 
            for: serviceType, 
            isActive: true 
        });

        if (!charges) {
            throw new Error(`No active charges found for ${serviceType}`);
        }

        // For time-based services (videoCall, audioCall, liveStream)
        if (['videoCall', 'audioCall', 'liveStream'].includes(serviceType)) {
            const timeUnit = charges.timeUnit || 60; // Default to 60 seconds if not specified
            const timeUnits = Math.ceil(duration / timeUnit);
            const totalCharges = timeUnits * charges.charges;

            return {
                serviceType,
                chargesPerUnit: charges.charges,
                timeUnit,
                timeUnits,
                duration,
                totalCharges,
                description: charges.description
            };
        }

        // For messaging (not time-based)
        return {
            serviceType,
            charges: charges.charges,
            totalCharges: charges.charges,
            description: charges.description
        };

    } catch (error) {
        throw error;
    }
};

// Static method to get messaging charges
diamondChargesSchema.statics.getMessagingCharges = async function() {
    try {
        const charges = await this.findOne({ 
            for: "messaging", 
            isActive: true 
        });

        if (!charges) {
            throw new Error("No active charges found for messaging");
        }

        return charges.charges;
    } catch (error) {
        throw error;
    }
};

// Static method to get all active charges
diamondChargesSchema.statics.getAllActiveCharges = async function() {
    try {
        const charges = await this.find({ isActive: true })
            .populate("updatedBy", "name email")
            .sort({ for: 1 });

        return charges.reduce((acc, charge) => {
            acc[charge.for] = {
                charges: charge.charges,
                timeUnit: charge.timeUnit,
                description: charge.description,
                updatedBy: charge.updatedBy
            };
            return acc;
        }, {});
    } catch (error) {
        throw error;
    }
};

// Static method to get charges for a specific service
diamondChargesSchema.statics.getChargesForService = async function(serviceType) {
    try {
        if (!['videoCall', 'audioCall', 'messaging', 'liveStream'].includes(serviceType)) {
            throw new Error(`Invalid service type: ${serviceType}`);
        }

        const charges = await this.findOne({ 
            for: serviceType, 
            isActive: true 
        }).populate("updatedBy", "name email");

        if (!charges) {
            throw new Error(`No active charges found for ${serviceType}`);
        }

        return charges;
    } catch (error) {
        throw error;
    }
};

// Instance method to calculate total cost for a specific duration (for time-based services)
diamondChargesSchema.methods.calculateCost = function(duration) {
    if (['videoCall', 'audioCall', 'liveStream'].includes(this.for)) {
        const timeUnits = Math.ceil(duration / (this.timeUnit || 60));
        return timeUnits * this.charges;
    }
    
    // For messaging, return flat rate
    return this.charges;
};

// Pre-save middleware to validate timeUnit for time-based services
diamondChargesSchema.pre('save', function(next) {
    // Ensure timeUnit is set for time-based services
    if (['videoCall', 'audioCall', 'liveStream'].includes(this.for)) {
        if (!this.timeUnit || this.timeUnit <= 0) {
            this.timeUnit = 60; // Default to 60 seconds
        }
    } else if (this.for === 'messaging') {
        // For messaging, timeUnit is not applicable
        this.timeUnit = undefined;
    }
    
    next();
});

// Pre-save middleware to ensure charges are positive
diamondChargesSchema.pre('save', function(next) {
    if (this.charges < 0) {
        return next(new Error('Charges must be non-negative'));
    }
    next();
});

const DiamondCharges = mongoose.model("DiamondCharges", diamondChargesSchema);

module.exports = DiamondCharges;
