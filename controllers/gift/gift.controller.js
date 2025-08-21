const Gift = require("../../Models/gift/gift.model");
const GiftCategory = require("../../Models/gift/gift-category.model");

// Create a new gift
const createGift = async (req, res) => {
    try {
        const { name, diamondCount, categoryId, icon, diamondIcon } = req.body;

        if (!name || !diamondCount || !categoryId) {
            return res.status(400).json({
                status: 400,
                message: "Name, diamondCount, and categoryId are required"
            });
        }

        if (!icon) {
            return res.status(400).json({
                status: 400,
                message: "Gift icon URL is required"
            });
        }

        // Check if category exists
        const category = await GiftCategory.findById(categoryId);
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Gift category not found"
            });
        }

        // Check if gift with same name already exists
        const existingGift = await Gift.findOne({ name });
        if (existingGift) {
            return res.status(400).json({
                status: 400,
                message: "Gift with this name already exists"
            });
        }

        // Create new gift
        const gift = await Gift.create({
            name,
            icon,
            diamonds: {
                icon: diamondIcon || icon, // Use diamondIcon if provided, otherwise use the same icon
                diamondCount: parseInt(diamondCount)
            },
            category: categoryId
        });

        return res.status(201).json({
            status: 201,
            message: "Gift created successfully",
            data: gift
        });
    } catch (error) {
        console.error("Error creating gift:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to create gift",
            error: error.message
        });
    }
};

// Get all gifts
const getAllGifts = async (req, res) => {
    try {
        const gifts = await Gift.find({})
            .populate("category", "name");

        return res.status(200).json({
            status: 200,
            message: "Gifts retrieved successfully",
            data: gifts
        });
    } catch (error) {
        console.error("Error retrieving gifts:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve gifts",
            error: error.message
        });
    }
};

// Get active gifts
const getActiveGifts = async (req, res) => {
    try {
        const gifts = await Gift.find({ isActive: true })
            .populate("category", "name");

        return res.status(200).json({
            status: 200,
            message: "Active gifts retrieved successfully",
            data: gifts
        });
    } catch (error) {
        console.error("Error retrieving active gifts:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve active gifts",
            error: error.message
        });
    }
};

// Get gifts by category
const getGiftsByCategory = async (req, res) => {
    try {
        const { categoryId } = req.params;

        // Check if category exists
        const category = await GiftCategory.findById(categoryId);
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Gift category not found"
            });
        }

        const gifts = await Gift.find({ 
            category: categoryId,
            isActive: true
        }).populate("category", "name");

        return res.status(200).json({
            status: 200,
            message: "Gifts retrieved successfully",
            data: gifts
        });
    } catch (error) {
        console.error("Error retrieving gifts by category:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve gifts by category",
            error: error.message
        });
    }
};

// Update a gift
const updateGift = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, diamondCount, categoryId, isActive, icon, diamondIcon } = req.body;

        // Check if gift exists
        const gift = await Gift.findById(id);
        if (!gift) {
            return res.status(404).json({
                status: 404,
                message: "Gift not found"
            });
        }

        // Check if name is being changed and if it already exists
        if (name && name !== gift.name) {
            const existingGift = await Gift.findOne({ name });
            if (existingGift) {
                return res.status(400).json({
                    status: 400,
                    message: "Gift with this name already exists"
                });
            }
            gift.name = name;
        }

        // Check if category exists if being changed
        if (categoryId) {
            const category = await GiftCategory.findById(categoryId);
            if (!category) {
                return res.status(404).json({
                    status: 404,
                    message: "Gift category not found"
                });
            }
            gift.category = categoryId;
        }

        // Update icons if provided
        if (icon) {
            gift.icon = icon;
        }

        if (diamondIcon) {
            gift.diamonds.icon = diamondIcon;
        }

        // Update diamond count if provided
        if (diamondCount) {
            gift.diamonds.diamondCount = parseInt(diamondCount);
        }

        // Update isActive if provided
        if (isActive !== undefined) {
            gift.isActive = isActive;
        }

        await gift.save();

        return res.status(200).json({
            status: 200,
            message: "Gift updated successfully",
            data: gift
        });
    } catch (error) {
        console.error("Error updating gift:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update gift",
            error: error.message
        });
    }
};

// Delete a gift
const deleteGift = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if gift exists
        const gift = await Gift.findById(id);
        if (!gift) {
            return res.status(404).json({
                status: 404,
                message: "Gift not found"
            });
        }

        // Delete gift
        await Gift.findByIdAndDelete(id);

        return res.status(200).json({
            status: 200,
            message: "Gift deleted successfully"
        });
    } catch (error) {
        console.error("Error deleting gift:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete gift",
            error: error.message
        });
    }
};

module.exports = {
    createGift,
    getAllGifts,
    getActiveGifts,
    getGiftsByCategory,
    updateGift,
    deleteGift
}; 