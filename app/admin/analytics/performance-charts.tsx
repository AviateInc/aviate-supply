"use client";

import { useState, type ReactNode } from "react";
import {
    Area,
    AreaChart,
    Bar,
    BarChart,
    CartesianGrid,
    Legend,
    Line,
    LineChart,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";

const finances = [
    { month: "Jan", netSales: 62400, grossProfit: 17620, orders: 420 },
    { month: "Feb", netSales: 71200, grossProfit: 20540, orders: 478 },
    { month: "Mar", netSales: 68700, grossProfit: 19060, orders: 452 },
    { month: "Apr", netSales: 79600, grossProfit: 23010, orders: 513 },
    { month: "May", netSales: 86700, grossProfit: 25860, orders: 580 },
    { month: "Jun", netSales: 82400, grossProfit: 23890, orders: 540 },
    { month: "Jul", netSales: 92000, grossProfit: 27140, orders: 609 },
    { month: "Aug", netSales: 98500, grossProfit: 30200, orders: 658 },
    { month: "Sep", netSales: 94300, grossProfit: 28010, orders: 630 },
    { month: "Oct", netSales: 110600, grossProfit: 33640, orders: 730 },
    { month: "Nov", netSales: 105100, grossProfit: 31190, orders: 681 },
    { month: "Dec", netSales: 121700, grossProfit: 37820, orders: 784 },
];

const inventory = [
    { category: "Safety & PPE", short: "Safety", onHand: 1180, target: 940 },
    { category: "Tools & equipment", short: "Tools", onHand: 620, target: 750 },
    {
        category: "Office supplies",
        short: "Office",
        onHand: 1640,
        target: 1420,
    },
    {
        category: "Janitorial & facility",
        short: "Facility",
        onHand: 870,
        target: 1050,
    },
    {
        category: "Electrical & lighting",
        short: "Electrical",
        onHand: 540,
        target: 500,
    },
];

const stockHealth = [
    { name: "Healthy", value: 348, fill: "var(--analytics-teal)" },
    { name: "Low stock", value: 57, fill: "var(--analytics-gold)" },
    { name: "Out of stock", value: 15, fill: "var(--analytics-red)" },
];
const usd = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
});
const compactUsd = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
});
const count = new Intl.NumberFormat("en-US");
const axis = {
    stroke: "var(--muted)",
    fontSize: 12,
    axisLine: false,
    tickLine: false,
};
const tooltip = {
    contentStyle: {
        background: "var(--surface)",
        border: "1px solid var(--line)",
        borderRadius: 6,
    },
    labelStyle: { color: "var(--ink)" },
    itemStyle: { color: "var(--ink)" },
};
const chartMotion = {
    isAnimationActive: "auto",
    animationDuration: 680,
    animationEasing: "ease-out",
} as const;
const colors = {
    sales: "var(--analytics-teal)",
    profit: "var(--analytics-gold)",
    orders: "var(--analytics-blue)",
};

function Figure({
    title,
    description,
    children,
    headings,
    rows,
}: {
    title: string;
    description: string;
    children: ReactNode;
    headings: string[];
    rows: string[][];
}) {
    return (
        <section className="account-card analytics-card">
            <h3>{title}</h3>
            <p>{description}</p>
            <div className="analytics-plot">
                <ResponsiveContainer width="100%" height={250} minWidth={0}>
                    {children}
                </ResponsiveContainer>
            </div>
            <details>
                <summary>View {title.toLowerCase()} data</summary>
                <div className="workspace-table">
                    <table>
                        <caption>{title} sample values</caption>
                        <thead>
                            <tr>
                                {headings.map((heading) => (
                                    <th key={heading} scope="col">
                                        {heading}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(([first, ...values]) => (
                                <tr key={first}>
                                    <th scope="row">{first}</th>
                                    {values.map((value, index) => (
                                        <td key={headings[index + 1]}>
                                            {value}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </section>
    );
}

export default function PerformanceCharts() {
    const [months, setMonths] = useState(6);
    const period = finances.slice(-months);
    const totals = period.reduce(
        (total, month) => ({
            sales: total.sales + month.netSales,
            profit: total.profit + month.grossProfit,
            orders: total.orders + month.orders,
        }),
        { sales: 0, profit: 0, orders: 0 },
    );
    const onHand = inventory.reduce(
        (total, category) => total + category.onHand,
        0,
    );
    const skuCount = stockHealth.reduce(
        (total, status) => total + status.value,
        0,
    );
    const dateRange = `${period[0].month}–Dec 2025`;

    return (
        <div className="analytics-workspace">
            <section aria-labelledby="financial-performance">
                <div className="analytics-heading">
                    <div>
                        <h2 id="financial-performance">
                            Financial performance
                        </h2>
                        <p>{dateRange} · USD</p>
                    </div>
                    <label>
                        Financial period
                        <select
                            value={months}
                            onChange={(event) =>
                                setMonths(Number(event.target.value))
                            }
                        >
                            <option value={3}>Last 3 sample months</option>
                            <option value={6}>Last 6 sample months</option>
                            <option value={12}>Full sample year</option>
                        </select>
                    </label>
                </div>
                <dl
                    className="finance-metrics"
                    aria-label="Sample financial totals"
                >
                    <div>
                        <dt>Net sales</dt>
                        <dd>{usd.format(totals.sales)}</dd>
                    </div>
                    <div>
                        <dt>Gross profit</dt>
                        <dd>{usd.format(totals.profit)}</dd>
                    </div>
                    <div>
                        <dt>Gross margin</dt>
                        <dd>
                            {((totals.profit / totals.sales) * 100).toFixed(1)}%
                        </dd>
                    </div>
                    <div>
                        <dt>Orders</dt>
                        <dd>{count.format(totals.orders)}</dd>
                    </div>
                </dl>
                <div className="analytics-grid">
                    <Figure
                        title="Sales and gross profit"
                        description="Monthly net sales and gross profit in USD."
                        headings={["Month", "Net sales", "Gross profit"]}
                        rows={period.map((row) => [
                            row.month,
                            usd.format(row.netSales),
                            usd.format(row.grossProfit),
                        ])}
                    >
                        <AreaChart
                            data={period}
                            margin={{ right: 10, top: 10 }}
                            accessibilityLayer
                            aria-label="Sample sales and gross profit by month"
                        >
                            <CartesianGrid
                                vertical={false}
                                stroke="var(--line)"
                            />
                            <XAxis dataKey="month" {...axis} />
                            <YAxis
                                width={56}
                                tickFormatter={(value: number) =>
                                    compactUsd.format(value)
                                }
                                {...axis}
                            />
                            <Tooltip
                                {...tooltip}
                                formatter={(value) => usd.format(Number(value))}
                            />
                            <Legend />
                            <Area
                                dataKey="netSales"
                                name="Net sales"
                                type="monotone"
                                stroke={colors.sales}
                                fill={colors.sales}
                                fillOpacity={0.16}
                                strokeWidth={2}
                                {...chartMotion}
                            />
                            <Area
                                dataKey="grossProfit"
                                name="Gross profit"
                                type="monotone"
                                stroke={colors.profit}
                                fill={colors.profit}
                                fillOpacity={0.12}
                                strokeWidth={2}
                                {...chartMotion}
                                animationBegin={70}
                            />
                        </AreaChart>
                    </Figure>
                    <Figure
                        title="Order volume"
                        description="Monthly orders in the selected sample period."
                        headings={["Month", "Orders"]}
                        rows={period.map((row) => [
                            row.month,
                            count.format(row.orders),
                        ])}
                    >
                        <LineChart
                            data={period}
                            margin={{ right: 10, top: 10 }}
                            accessibilityLayer
                            aria-label="Sample orders by month"
                        >
                            <CartesianGrid
                                vertical={false}
                                stroke="var(--line)"
                            />
                            <XAxis dataKey="month" {...axis} />
                            <YAxis width={43} {...axis} />
                            <Tooltip {...tooltip} />
                            <Line
                                dataKey="orders"
                                name="Orders"
                                type="monotone"
                                stroke={colors.orders}
                                strokeWidth={3}
                                dot={{ r: 3 }}
                                {...chartMotion}
                            />
                        </LineChart>
                    </Figure>
                </div>
            </section>
            <section aria-labelledby="inventory-performance">
                <div className="analytics-heading">
                    <div>
                        <h2 id="inventory-performance">
                            Inventory performance
                        </h2>
                        <p>December 2025 sample snapshot</p>
                    </div>
                </div>
                <dl
                    className="finance-metrics"
                    aria-label="Sample inventory totals"
                >
                    <div>
                        <dt>Units on hand</dt>
                        <dd>{count.format(onHand)}</dd>
                    </div>
                    <div>
                        <dt>Tracked SKUs</dt>
                        <dd>{count.format(skuCount)}</dd>
                    </div>
                    <div>
                        <dt>Low-stock SKUs</dt>
                        <dd>{count.format(stockHealth[1].value)}</dd>
                    </div>
                    <div>
                        <dt>Out-of-stock SKUs</dt>
                        <dd>{count.format(stockHealth[2].value)}</dd>
                    </div>
                </dl>
                <div className="analytics-grid">
                    <Figure
                        title="Stock against target"
                        description="Units on hand and target inventory by category."
                        headings={["Category", "On hand", "Target"]}
                        rows={inventory.map((row) => [
                            row.category,
                            count.format(row.onHand),
                            count.format(row.target),
                        ])}
                    >
                        <BarChart
                            data={inventory}
                            margin={{ right: 10, top: 10 }}
                            accessibilityLayer
                            aria-label="Sample stock against target by category"
                        >
                            <CartesianGrid
                                vertical={false}
                                stroke="var(--line)"
                            />
                            <XAxis dataKey="short" {...axis} />
                            <YAxis width={46} {...axis} />
                            <Tooltip {...tooltip} />
                            <Legend />
                            <Bar
                                dataKey="onHand"
                                name="On hand"
                                fill={colors.sales}
                                radius={[3, 3, 0, 0]}
                                {...chartMotion}
                            />
                            <Bar
                                dataKey="target"
                                name="Target"
                                fill={colors.orders}
                                radius={[3, 3, 0, 0]}
                                {...chartMotion}
                                animationBegin={70}
                            />
                        </BarChart>
                    </Figure>
                    <Figure
                        title="SKU stock health"
                        description="Number of SKUs by inventory status."
                        headings={["Status", "SKUs"]}
                        rows={stockHealth.map(({ name, value }) => [
                            name,
                            count.format(value),
                        ])}
                    >
                        <PieChart
                            accessibilityLayer
                            aria-label="Sample SKUs by inventory status"
                        >
                            <Pie
                                data={stockHealth}
                                dataKey="value"
                                nameKey="name"
                                innerRadius="49%"
                                outerRadius="81%"
                                paddingAngle={2}
                                stroke="var(--surface)"
                                {...chartMotion}
                            />
                            <Tooltip
                                {...tooltip}
                                formatter={(value) => [
                                    count.format(Number(value)),
                                    "SKUs",
                                ]}
                            />
                            <Legend />
                        </PieChart>
                    </Figure>
                </div>
            </section>
        </div>
    );
}
