export type Product = {
    id: string;
    sku: string;
    name: string;
    brand: string;
    supplier: "Grainger" | "Staples";
    category: string;
    price: number;
    unit: string;
    art: string;
    color: string;
    description: string;
};

// Illustrative merchandising fixtures. Never submit these SKUs to a supplier.
export const demoProducts: Product[] = [
    {
        id: "safety-glasses",
        sku: "DEMO-GR-001",
        name: "Clear-view safety glasses",
        brand: "WORKPLACE SAFETY",
        supplier: "Grainger",
        category: "Safety & PPE",
        price: 12.45,
        unit: "each",
        art: "glasses",
        color: "#d8e5dc",
        description:
            "Lightweight protective eyewear for your everyday work kit. Illustrative product; specifications and certifications are not supplier verified.",
    },
    {
        id: "cordless-drill",
        sku: "DEMO-GR-002",
        name: "20V cordless drill kit",
        brand: "TOOLS & EQUIPMENT",
        supplier: "Grainger",
        category: "Tools & equipment",
        price: 169.0,
        unit: "kit",
        art: "drill",
        color: "#f2d983",
        description:
            "A versatile drill, battery and charger kit for maintenance tasks. Demonstration item with illustrative pricing.",
    },
    {
        id: "copy-paper",
        sku: "DEMO-ST-001",
        name: "Multipurpose copy paper",
        brand: "OFFICE ESSENTIALS",
        supplier: "Staples",
        category: "Office supplies",
        price: 48.99,
        unit: "carton",
        art: "paper",
        color: "#cfdce8",
        description:
            "An everyday paper supply for a busy office. Demonstration carton; final quantities and specifications will come from the supplier feed.",
    },
    {
        id: "work-gloves",
        sku: "DEMO-GR-003",
        name: "General purpose work gloves",
        brand: "WORKPLACE SAFETY",
        supplier: "Grainger",
        category: "Safety & PPE",
        price: 18.75,
        unit: "pair",
        art: "gloves",
        color: "#d6d1c8",
        description:
            "An everyday pair for general handling tasks. Sample only; no protective rating is claimed.",
    },
    {
        id: "cleaner",
        sku: "DEMO-ST-002",
        name: "All-purpose surface cleaner",
        brand: "FACILITY CARE",
        supplier: "Staples",
        category: "Janitorial & facility",
        price: 24.5,
        unit: "case",
        art: "bottle",
        color: "#c8dbd1",
        description:
            "Keep shared spaces ready for the day. Illustrative cleaning supply; supplier safety documentation is pending.",
    },
    {
        id: "desk-kit",
        sku: "DEMO-ST-003",
        name: "Everyday desk essentials",
        brand: "OFFICE ESSENTIALS",
        supplier: "Staples",
        category: "Office supplies",
        price: 22.9,
        unit: "set",
        art: "desk",
        color: "#d9cfbb",
        description:
            "The small essentials that keep your work moving. Illustrative stationery assortment.",
    },
    {
        id: "toolbox",
        sku: "DEMO-GR-004",
        name: "Heavy-duty tool storage",
        brand: "TOOLS & EQUIPMENT",
        supplier: "Grainger",
        category: "Tools & equipment",
        price: 64.0,
        unit: "each",
        art: "toolbox",
        color: "#c5d5df",
        description:
            "A portable home for essential tools. Demonstration product; supplier details are not yet connected.",
    },
    {
        id: "led-light",
        sku: "DEMO-GR-005",
        name: "Portable LED work light",
        brand: "FACILITY ESSENTIALS",
        supplier: "Grainger",
        category: "Electrical & lighting",
        price: 39.95,
        unit: "each",
        art: "light",
        color: "#eddb9e",
        description:
            "Task lighting for your next project. Illustrative product and price; technical specifications pending supplier data.",
    },
];

export const categories = [
    "Safety & PPE",
    "Tools & equipment",
    "Office supplies",
    "Janitorial & facility",
    "Electrical & lighting",
];

export const money = (cents: number) =>
    new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
    }).format(cents / 100);
