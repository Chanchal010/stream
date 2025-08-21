const GiftCategory = require("../../Models/gift/gift-category.model");

// Create a new gift category
const createGiftCategory = async (req, res) => {
    try {
        console.log("Creating gift category, request body:", req.body);
        console.log("Admin user:", req.admin ? req.admin.email : "Not available");
        
        const { name } = req.body;

        if (!name) {
            return res.status(400).json({
                status: 400,
                message: "Category name is required"
            });
        }

        // Check if category already exists
        const existingCategory = await GiftCategory.findOne({ name });
        if (existingCategory) {
            return res.status(400).json({
                status: 400,
                message: "Gift category with this name already exists"
            });
        }

        // Create new category
        const category = await GiftCategory.create({ name });
        console.log("Gift category created:", category);

        return res.status(201).json({
            status: 201,
            message: "Gift category created successfully",
            data: category
        });
    } catch (error) {
        console.error("Error creating gift category:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to create gift category",
            error: error.message
        });
    }
};

// Get all gift categories
const getAllGiftCategories = async (req, res) => {
    try {
        const categories = await GiftCategory.find({});

        return res.status(200).json({
            status: 200,
            message: "Gift categories retrieved successfully",
            data: categories
        });
    } catch (error) {
        console.error("Error retrieving gift categories:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve gift categories",
            error: error.message
        });
    }
};

// Get active gift categories
const getActiveGiftCategories = async (req, res) => {
    try {
        const categories = await GiftCategory.find({ isActive: true });

        return res.status(200).json({
            status: 200,
            message: "Active gift categories retrieved successfully",
            data: categories
        });
    } catch (error) {
        console.error("Error retrieving active gift categories:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve active gift categories",
            error: error.message
        });
    }
};

// Update a gift category
const updateGiftCategory = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, isActive } = req.body;

        // Check if category exists
        const category = await GiftCategory.findById(id);
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Gift category not found"
            });
        }

        // Check if name is being changed and if it already exists
        if (name && name !== category.name) {
            const existingCategory = await GiftCategory.findOne({ name });
            if (existingCategory) {
                return res.status(400).json({
                    status: 400,
                    message: "Gift category with this name already exists"
                });
            }
            category.name = name;
        }

        // Update isActive if provided
        if (isActive !== undefined) {
            category.isActive = isActive;
        }

        await category.save();

        return res.status(200).json({
            status: 200,
            message: "Gift category updated successfully",
            data: category
        });
    } catch (error) {
        console.error("Error updating gift category:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update gift category",
            error: error.message
        });
    }
};

// Delete a gift category
const deleteGiftCategory = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if category exists
        const category = await GiftCategory.findById(id);
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Gift category not found"
            });
        }

        // Delete category
        await GiftCategory.findByIdAndDelete(id);

        return res.status(200).json({
            status: 200,
            message: "Gift category deleted successfully"
        });
    } catch (error) {
        console.error("Error deleting gift category:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete gift category",
            error: error.message
        });
    }
};

module.exports = {
    createGiftCategory,
    getAllGiftCategories,
    getActiveGiftCategories,
    updateGiftCategory,
    deleteGiftCategory
}; 