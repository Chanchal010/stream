const DiamondCharges = require("../../Models/admin/diamond-charges.model");
const mongoose = require("mongoose");

/**
 * Get all diamond charges configurations
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getAllDiamondCharges = async (req, res) => {
    try {
        const charges = await DiamondCharges.find()
            .populate({
                path: "updatedBy",
                select: "name email"
            })
            .sort({ for: 1 });

        return res.status(200).json({
            status: 200,
            message: "Diamond charges retrieved successfully",
            data: charges
        });
    } catch (error) {
        console.error("Error retrieving diamond charges:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve diamond charges",
            error: error.message
        });
    }
};

/**
 * Get active diamond charges configurations
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getActiveDiamondCharges = async (req, res) => {
    try {
        const charges = await DiamondCharges.find({ isActive: true })
            .populate({
                path: "updatedBy",
                select: "name email"
            })
            .sort({ for: 1 });

        return res.status(200).json({
            status: 200,
            message: "Active diamond charges retrieved successfully",
            data: charges
        });
    } catch (error) {
        console.error("Error retrieving active diamond charges:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve active diamond charges",
            error: error.message
        });
    }
};

/**
 * Get diamond charges for a specific service
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const getDiamondChargesForService = async (req, res) => {
    try {
        const { serviceType } = req.params;

        // Validate service type - UPDATED to include liveStream
        const validServices = ["videoCall", "audioCall", "messaging", "liveStream"];
        if (!validServices.includes(serviceType)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid service type. Valid types: videoCall, audioCall, messaging, liveStream"
            });
        }

        const charges = await DiamondCharges.findOne({
            for: serviceType,
            isActive: true
        }).populate({
            path: "updatedBy",
            select: "name email"
        });

        if (!charges) {
            return res.status(404).json({
                status: 404,
                message: `No active charges found for ${serviceType}`
            });
        }

        return res.status(200).json({
            status: 200,
            message: `Diamond charges for ${serviceType} retrieved successfully`,
            data: charges
        });
    } catch (error) {
        console.error("Error retrieving diamond charges for service:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve diamond charges for service",
            error: error.message
        });
    }
};

/**
 * Create or update diamond charges for a service
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const createOrUpdateDiamondCharges = async (req, res) => {
    try {
        const { for: serviceType, charges, timeUnit, description, isActive } = req.body;
        const adminId = req.admin._id;

        // Validate required fields
        if (!serviceType || charges === undefined || !description) {
            return res.status(400).json({
                status: 400,
                message: "Service type, charges, and description are required"
            });
        }

        // Validate service type - UPDATED to include liveStream
        const validServices = ["videoCall", "audioCall", "messaging", "liveStream"];
        if (!validServices.includes(serviceType)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid service type. Valid types: videoCall, audioCall, messaging, liveStream"
            });
        }

        // Validate charges
        if (isNaN(charges) || charges < 0) {
            return res.status(400).json({
                status: 400,
                message: "Charges must be a non-negative number"
            });
        }

        // Validate timeUnit for call services and live stream - UPDATED to include liveStream
        if ((serviceType === "videoCall" || serviceType === "audioCall" || serviceType === "liveStream") && timeUnit && (isNaN(timeUnit) || timeUnit < 1)) {
            return res.status(400).json({
                status: 400,
                message: "Time unit must be a positive number for call services and live stream"
            });
        }

        // Check if charges already exist for this service
        let diamondCharges = await DiamondCharges.findOne({ for: serviceType });

        if (diamondCharges) {
            // Update existing charges
            diamondCharges.charges = parseInt(charges);
            diamondCharges.description = description;
            diamondCharges.isActive = isActive !== undefined ? isActive : true;
            diamondCharges.updatedBy = adminId;

            // UPDATED: Include liveStream for timeUnit validation
            if (timeUnit && (serviceType === "videoCall" || serviceType === "audioCall" || serviceType === "liveStream")) {
                diamondCharges.timeUnit = parseInt(timeUnit);
            }

            await diamondCharges.save();

            await diamondCharges.populate({
                path: "updatedBy",
                select: "name email"
            });

            return res.status(200).json({
                status: 200,
                message: `Diamond charges for ${serviceType} updated successfully`,
                data: diamondCharges
            });
        } else {
            // Create new charges
            const chargesData = {
                for: serviceType,
                charges: parseInt(charges),
                description,
                isActive: isActive !== undefined ? isActive : true,
                updatedBy: adminId
            };

            // UPDATED: Include liveStream for timeUnit validation
            if (timeUnit && (serviceType === "videoCall" || serviceType === "audioCall" || serviceType === "liveStream")) {
                chargesData.timeUnit = parseInt(timeUnit);
            }

            diamondCharges = await DiamondCharges.create(chargesData);

            await diamondCharges.populate({
                path: "updatedBy",
                select: "name email"
            });

            return res.status(201).json({
                status: 201,
                message: `Diamond charges for ${serviceType} created successfully`,
                data: diamondCharges
            });
        }
    } catch (error) {
        console.error("Error creating/updating diamond charges:", error);

        // Handle validation errors
        if (error.name === 'ValidationError') {
            return res.status(400).json({
                status: 400,
                message: "Validation error",
                error: error.message
            });
        }

        return res.status(500).json({
            status: 500,
            message: "Failed to create/update diamond charges",
            error: error.message
        });
    }
};

/**
 * Delete diamond charges for a service
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const deleteDiamondCharges = async (req, res) => {
    try {
        const { serviceType } = req.params;

        // Validate service type - UPDATED to include liveStream
        const validServices = ["videoCall", "audioCall", "messaging", "liveStream"];
        if (!validServices.includes(serviceType)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid service type. Valid types: videoCall, audioCall, messaging, liveStream"
            });
        }

        const deletedCharges = await DiamondCharges.findOneAndDelete({ for: serviceType });

        if (!deletedCharges) {
            return res.status(404).json({
                status: 404,
                message: `No charges found for ${serviceType}`
            });
        }

        return res.status(200).json({
            status: 200,
            message: `Diamond charges for ${serviceType} deleted successfully`,
            data: deletedCharges
        });
    } catch (error) {
        console.error("Error deleting diamond charges:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete diamond charges",
            error: error.message
        });
    }
};

/**
 * Toggle active status of diamond charges
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const toggleDiamondChargesStatus = async (req, res) => {
    try {
        const { serviceType } = req.params;
        const adminId = req.admin._id;

        // Validate service type - UPDATED to include liveStream
        const validServices = ["videoCall", "audioCall", "messaging", "liveStream"];
        if (!validServices.includes(serviceType)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid service type. Valid types: videoCall, audioCall, messaging, liveStream"
            });
        }

        const diamondCharges = await DiamondCharges.findOne({ for: serviceType });

        if (!diamondCharges) {
            return res.status(404).json({
                status: 404,
                message: `No charges found for ${serviceType}`
            });
        }

        // Toggle status
        diamondCharges.isActive = !diamondCharges.isActive;
        diamondCharges.updatedBy = adminId;
        await diamondCharges.save();

        await diamondCharges.populate({
            path: "updatedBy",
            select: "name email"
        });

        return res.status(200).json({
            status: 200,
            message: `Diamond charges for ${serviceType} ${diamondCharges.isActive ? 'activated' : 'deactivated'} successfully`,
            data: diamondCharges
        });
    } catch (error) {
        console.error("Error toggling diamond charges status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to toggle diamond charges status",
            error: error.message
        });
    }
};

module.exports = {
    getAllDiamondCharges,
    getActiveDiamondCharges,
    getDiamondChargesForService,
    createOrUpdateDiamondCharges,
    deleteDiamondCharges,
    toggleDiamondChargesStatus
};
