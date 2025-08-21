const Price = require("../../Models/gift/price.model");

// Create a new price package
const createPrice = async (req, res) => {
    try {
        const { diamondCount, price, isActive } = req.body;

        if (!diamondCount || !price) {
            return res.status(400).json({
                status: 400,
                message: "Diamond count and price are required"
            });
        }

        // Check if price package with same diamond count already exists
        const existingPrice = await Price.findOne({ diamondCount });
        if (existingPrice) {
            return res.status(400).json({
                status: 400,
                message: "Price package with this diamond count already exists"
            });
        }

        // Create new price package
        const pricePackage = await Price.create({
            diamondCount: parseInt(diamondCount),
            price: parseFloat(price),
            currency: "INR",
            isActive: isActive !== undefined ? isActive : true
        });

        return res.status(201).json({
            status: 201,
            message: "Price package created successfully",
            data: pricePackage
        });
    } catch (error) {
        console.error("Error creating price package:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to create price package",
            error: error.message
        });
    }
};

// Get all price packages
const getAllPrices = async (req, res) => {
    try {
        const prices = await Price.find({}).sort({ diamondCount: 1 });

        return res.status(200).json({
            status: 200,
            message: "Price packages retrieved successfully",
            data: prices
        });
    } catch (error) {
        console.error("Error retrieving price packages:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve price packages",
            error: error.message
        });
    }
};

// Get active price packages
const getActivePrices = async (req, res) => {
    try {
        const prices = await Price.find({ isActive: true }).sort({ diamondCount: 1 });

        return res.status(200).json({
            status: 200,
            message: "Active price packages retrieved successfully",
            data: prices
        });
    } catch (error) {
        console.error("Error retrieving active price packages:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve active price packages",
            error: error.message
        });
    }
};

// Update a price package
const updatePrice = async (req, res) => {
    try {
        const { id } = req.params;
        const { diamondCount, price, isActive } = req.body;

        // Check if price package exists
        const pricePackage = await Price.findById(id);
        if (!pricePackage) {
            return res.status(404).json({
                status: 404,
                message: "Price package not found"
            });
        }

        // Check if diamond count is being changed and if it already exists
        if (diamondCount && diamondCount !== pricePackage.diamondCount) {
            const existingPrice = await Price.findOne({ diamondCount });
            if (existingPrice) {
                return res.status(400).json({
                    status: 400,
                    message: "Price package with this diamond count already exists"
                });
            }
            pricePackage.diamondCount = parseInt(diamondCount);
        }

        // Update other fields if provided
        if (price) {
            pricePackage.price = parseFloat(price);
        }

        if (isActive !== undefined) {
            pricePackage.isActive = isActive;
        }

        await pricePackage.save();

        return res.status(200).json({
            status: 200,
            message: "Price package updated successfully",
            data: pricePackage
        });
    } catch (error) {
        console.error("Error updating price package:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update price package",
            error: error.message
        });
    }
};

// Delete a price package
const deletePrice = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if price package exists
        const pricePackage = await Price.findById(id);
        if (!pricePackage) {
            return res.status(404).json({
                status: 404,
                message: "Price package not found"
            });
        }

        // Delete price package
        await Price.findByIdAndDelete(id);

        return res.status(200).json({
            status: 200,
            message: "Price package deleted successfully"
        });
    } catch (error) {
        console.error("Error deleting price package:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete price package",
            error: error.message
        });
    }
};

module.exports = {
    createPrice,
    getAllPrices,
    getActivePrices,
    updatePrice,
    deletePrice
}; 