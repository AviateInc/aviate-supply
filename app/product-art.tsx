export default function ProductArt({
    kind,
    color,
}: {
    kind: string;
    color: string;
}) {
    return (
        <svg viewBox="0 0 240 180" aria-hidden="true" className="product-art">
            <defs>
                <linearGradient id={`shade-${kind}`} x2="0.8" y2="1">
                    <stop stopColor={color} />
                    <stop offset="1" stopColor="#647780" />
                </linearGradient>
            </defs>
            <ellipse
                cx="124"
                cy="151"
                rx="66"
                ry="8"
                fill="#19333f"
                opacity=".08"
            />
            {kind === "glasses" && (
                <g transform="rotate(-12 120 90)">
                    <path
                        d="M41 83 27 52 45 47 66 73M177 74l28-27 12 8-21 44"
                        fill="none"
                        stroke="#1e3543"
                        strokeWidth="7"
                        strokeLinejoin="round"
                    />
                    <path
                        d="M46 76q30-13 66 0h15q31-13 66 0l-8 42q-28 21-54-3l-7-22-9 22q-30 24-60 0Z"
                        fill={color}
                        fillOpacity=".6"
                        stroke="#203b49"
                        strokeWidth="6"
                    />
                    <path
                        d="m62 84 34 23m43-23 32 19"
                        stroke="white"
                        strokeWidth="5"
                        opacity=".8"
                    />
                </g>
            )}
            {kind === "drill" && (
                <g transform="rotate(-12 120 90)">
                    <path
                        d="M54 47h103v51h-42l11 48H87L70 93H54Z"
                        fill={color}
                        stroke="#253e48"
                        strokeWidth="3"
                    />
                    <path
                        d="M156 54h27v36h-27M78 132h63v23H78Z"
                        fill="#20333e"
                    />
                    <path
                        d="M182 68h32v8h-32M59 56h31M59 65h31M59 74h31"
                        stroke="#52616a"
                        strokeWidth="4"
                    />
                    <path d="m113 102 11 2" stroke="#20333e" strokeWidth="10" />
                </g>
            )}
            {kind === "paper" && (
                <g transform="rotate(-8 120 90)">
                    <path
                        d="m56 58 102-17 38 27-103 18Z"
                        fill="#fff"
                        stroke="#aabcc8"
                    />
                    <path d="M56 58v70l37 28V86Z" fill="#b0c3d0" />
                    <path d="m93 86 103-18v70L93 156Z" fill={color} />
                    <path d="m93 106 103-18v27L93 133Z" fill="#263f52" />
                    <text
                        x="110"
                        y="116"
                        fontSize="12"
                        fill="white"
                        fontWeight="700"
                    >
                        EVERYDAY
                    </text>
                    <path
                        d="m63 67 21 16m-21-9 21 16m-21-9 21 16"
                        stroke="#e9eff3"
                        strokeWidth="2"
                    />
                </g>
            )}
            {kind === "gloves" && (
                <g
                    fill={color}
                    stroke="#58656a"
                    strokeWidth="2"
                    transform="rotate(-18 120 90)"
                >
                    <path d="M57 144 45 88q-2-15 9-14l9 15V43q1-16 12-7l5 40 2-49q5-13 13-3l2 49 5-41q7-11 13 1l-2 46 8-24q10-6 11 6l-6 55-16 29Z" />
                    <path d="m113 148 3-43 28-52q7-10 13-1l-13 35 24-43q10-10 13 3l-19 42 28-32q12-5 9 9l-24 32 23-14q14-1 6 11l-33 28-18 33Z" />
                    <path
                        d="m60 122 48-8m16 15 36 7"
                        stroke="#223d49"
                        strokeWidth="9"
                    />
                </g>
            )}
            {kind === "bottle" && (
                <g>
                    <path d="M97 47h43v15h-43Z" fill="#263d48" />
                    <path d="m91 28 63 1 13 13-38 8-32-9Z" fill="#263d48" />
                    <path
                        d="M101 61h34l18 33v49q0 12-13 12H90q-14 0-14-12V97Z"
                        fill={color}
                        stroke="#8eaaa0"
                        strokeWidth="2"
                    />
                    <path d="M77 104h76v35H77Z" fill="#fff" />
                    <path
                        d="M90 114h50m-44 9h38"
                        stroke="#497866"
                        strokeWidth="4"
                    />
                </g>
            )}
            {kind === "desk" && (
                <g>
                    <path d="M54 74h74v71H54Z" fill={color} />
                    <path d="M58 65h74v72H58Z" fill="#f6eecf" />
                    <path
                        d="M66 57h74v72H66Z"
                        fill="#f8f1d9"
                        stroke="#d1c7a9"
                    />
                    <path d="m147 41 11-3 31 96-11 4Z" fill="#d5b65e" />
                    <path d="m178 138 11-4-2 19Z" fill="#283a46" />
                    <path
                        d="M82 75h43m-43 12h43m-43 12h30"
                        stroke="#d5cdb9"
                        strokeWidth="2"
                    />
                </g>
            )}
            {kind === "toolbox" && (
                <g>
                    <path
                        d="M92 48V33h58v15"
                        fill="none"
                        stroke="#263e4b"
                        strokeWidth="10"
                    />
                    <path
                        d="m49 58 146-9 11 84-143 13Z"
                        fill={color}
                        stroke="#263e4b"
                        strokeWidth="4"
                    />
                    <path d="m49 58 146-9 4 31-146 10Z" fill="#283f4c" />
                    <path
                        d="m80 78 12-1 2 24-12 1m71-29 12-1 2 24-12 1"
                        fill="#c1a252"
                    />
                </g>
            )}
            {kind === "light" && (
                <g transform="rotate(-8 120 90)">
                    <path
                        d="M83 56V39h78v17"
                        fill="none"
                        stroke="#263d48"
                        strokeWidth="7"
                    />
                    <rect
                        x="73"
                        y="53"
                        width="99"
                        height="77"
                        rx="9"
                        fill={color}
                        stroke="#263d48"
                        strokeWidth="5"
                    />
                    <rect
                        x="86"
                        y="65"
                        width="73"
                        height="51"
                        rx="3"
                        fill="#f9f5de"
                    />
                    <path
                        d="M78 99v43h90V98M104 142v10m36-10v10"
                        fill="none"
                        stroke="#263d48"
                        strokeWidth="7"
                    />
                    <path
                        d="M100 79h47m-47 11h47m-47 11h47"
                        stroke="#e6dab1"
                        strokeWidth="4"
                    />
                </g>
            )}
        </svg>
    );
}
