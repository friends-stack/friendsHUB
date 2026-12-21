import React from 'react';
import { motion } from 'framer-motion';
import {
  Home, Building, Layout, User, Search, Heart, MapPin,
  TrendingUp, Star, ArrowRight, Menu, Bell, LogIn, CheckCircle, LogOut,
  Phone, Mail, MessageCircle, FileText, ShieldCheck, Sparkles, Eye, EyeOff
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

// Tiny 36px inline WebP placeholder so Hero never renders an empty grey box before decode
const HERO_LQIP_BG =
  'url("data:image/webp;base64,UklGRqABAABXRUJQVlA4IJQBAAAwCgCdASokACQAPt1gqU6opSOiKqlZEBuJbACnR3V+wXMxC20qpZ9Ws8DfPoa02iX1tz910Fip6fzTaKzw4H3YlVUZaiK3sut5ZTx13bpMhtj+qtje7QRFwAAA/rnhvGwT10AB6sgkRYSGHhXlQa98k+/OOjac4Soc+6T87t+7Pt5foMSevUivujwa3hbh7zSBApf87tjMmyZqgAdv6ax4jjvTgPK8MwUijW9u8LwQIWwwCZmbJmuW7q0mWSFkN3qPTla8SiHwbCBKd0+9JSGVIzoKie1Z40vZ0fIzb6FCjy3bNBU3foWsGJsnLL0yBpLgOtl4ITRJ9va3DP6EKDjYNoGw9o+e3WoXoNBoCUNBdSrhK6GHyn2XyUte4DF9CbucSfatjbKKRP1u8nAFL2/OXhf8Bb6nel1sqDXrO/Af8MvXv95996RwfJqxzuLUzuv2oC5wdsCCrTsVtdokXZBfGnq1g6zvvFS1IC+Z1CFGFoPpsrQf2hUKIhvO+EdyZjF8wPcQ8aHJHO4+x7UBje4AAB2AAA==")';

const preloadedImageUrls = new Set();
const preloadImage = (url) => {
  if (!url || typeof window === 'undefined' || preloadedImageUrls.has(url)) return;
  preloadedImageUrls.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
};

const preloadPropertyViews = (property) => {
  if (!property) return;
  preloadImage(property.image);
  if (property.views) {
    preloadImage(property.views.front);
    preloadImage(property.views.side);
    preloadImage(property.views.top);
  }
};

// 24 Prestigious local Ethiopian Estates, all unified under the architectural CAD/3D rendering concept.
// Every property has a dedicated perpendicular Front facade rendering, a flat Side elevation rendering, and a clean elevated Top/axonometric model projection.
const luxuryProperties = [
  // ================= VILLAS (8) =================
  {
    id: 'v1',
    type: 'Villas',
    image: '/sheger_front.webp',
    title: 'Sheger Luxury Villa',
    price: '240,000,000 ETB',
    location: 'Bole Residential Zone, Addis Ababa',
    tags: ['Elite', 'Infinity Pool', 'Smart Home'],
    features: {
      beds: 6,
      baths: 8,
      sqm: 1200,
      amenities: ['Heated Infinity Pool', 'Cozy Family Cinema', 'Built-in Safe Room', 'AI Smart Home Control', '8-Car Basement Parking', 'Secured Perimeter Fence']
    },
    views: {
      front: '/sheger_front.webp',
      side: '/sheger_side.webp',
      top: '/sheger_top.webp'
    },
    description: 'This breathtaking family villa features beautiful stone work, a warm infinity pool for hot days, and simple smart home controls. Located in a secure, quiet corner of Bole, it is perfect for families who appreciate fine modern living in the capital.',
    status: '🔴 Just Listed',
    story: "Host diplomats in your private cinema. This is not a home — it is a statement of power.",
  },
  {
    id: 'v2',
    type: 'Villas',
    image: '/adey_villa_front.webp',
    title: 'Adey Abeba Garden Villa',
    price: '180,000,000 ETB',
    location: 'Sarbet, Addis Ababa',
    tags: ['Modern', 'Heated Floors', 'Wine Cellar'],
    features: {
      beds: 5,
      baths: 6,
      sqm: 950,
      amenities: ['Custom Exposed Concrete Design', 'Underfloor Heating', 'Climatized Wine Cellar', 'Private Fitness Room', 'Sunny Rooftop Terrace', 'Hybrid Solar Grid System']
    },
    views: {
      front: '/adey_villa_front.webp',
      side: '/adey_villa_side.webp',
      top: '/adey_villa_top.webp'
    },
    description: 'A cozy and welcoming contemporary home designed for families who love hosting guests. Features underfloor heating for cool Addis mornings, a beautifully built private cellar, and a spacious green lawn where children can play safely.',
    story: "Wake up to Addis mornings with heated floors and espresso from your sun-drenched terrace.",
  },
  {
    id: 'v3',
    type: 'Villas',
    image: '/taitu_front.webp',
    title: 'Taitu Palace Estate',
    price: '345,000,000 ETB',
    location: 'Old Airport Road, Addis Ababa',
    tags: ['Grand', 'Helipad', 'Exclusive'],
    features: {
      beds: 7,
      baths: 9,
      sqm: 1600,
      amenities: ['Private Rooftop Helipad', '12-Car Showroom Garage', 'Indoor Olympic Pool', 'Detached Staff Quarters', 'Borehole Water System', 'Biometric Gate Access']
    },
    views: {
      front: '/taitu_front.webp',
      side: '/taitu_side.webp',
      top: '/taitu_top.webp'
    },
    description: 'A stunning traditional manor situated in the elegant neighborhood of Old Airport. This spacious estate includes a private pool house, professional water borehole filters, and beautifully landscaped gardens filled with local highland flowers.',
    status: '⏳ Under Offer',
    story: "Your own helipad. Your own pool house. Your own dynasty begins at Taitu Palace.",
  },
  {
    id: 'v4',
    type: 'Villas',
    image: '/hora_crater_front.webp',
    title: 'Hora Crater Lake Villa',
    price: '135,000,000 ETB',
    location: 'Babogaya Lake Ridge, Bishoftu',
    tags: ['Crater View', 'Eco-Tech', 'Pool'],
    features: {
      beds: 5,
      baths: 6,
      sqm: 850,
      amenities: ['360° Crater Lake Views', 'Organic Greenhouse', 'Tesla Battery Backup', 'Outdoor Stone Firepit', 'Private Spa & Sauna', 'Water Recycling Setup']
    },
    views: {
      front: '/hora_crater_front.webp',
      side: '/hora_crater_side.webp',
      top: '/hora_crater_top.webp'
    },
    description: 'Wake up to the spectacular views of Babogaya Crater Lake in Bishoftu. This environment-friendly stone villa matches the local cliffs, offering a peaceful infinity pool, huge wrap-around wooden decks, and quiet garden paths for resting.',
    story: "Sip Ethiopian coffee watching flamingos land on a volcanic crater lake — from your living room.",
  },
  {
    id: 'v5',
    type: 'Villas',
    image: '/selam_glass_front.webp',
    title: 'Selam Glass Villa',
    price: '190,000,000 ETB',
    location: 'CMC Green Zone, Addis Ababa',
    tags: ['Glass-walls', 'Pool', 'Elevator'],
    features: {
      beds: 4,
      baths: 5,
      sqm: 1100,
      amenities: ['Double-glazed Glass Walls', 'Internal Glass Elevator', 'Sunken Courtyard Pool', 'Outdoor Lounge Pavilions', 'Smart VRV Air Conditioning', 'High-end Chef Kitchen']
    },
    views: {
      front: '/selam_glass_front.webp',
      side: '/selam_glass_side.webp',
      top: '/selam_glass_top.webp'
    },
    description: 'A modern glasshouse sanctuary that blends beautiful indoor spaces with lush green gardens in CMC. It features a private lift, open-plan dining area, and a central blue pool perfect for refreshing afternoon swims.',
    story: "Where ancient Lalibela stone meets modern genius. A villa that tells a thousand-year story.",
  },
  {
    id: 'v7',
    type: 'Villas',
    image: '/goha_hawassa_front.webp',
    title: 'Goha Hawassa Lake Villa',
    price: '155,000,000 ETB',
    location: 'Lakeside Drive, Hawassa',
    tags: ['Lakefront', 'Quiet', 'Infinity Spa'],
    features: {
      beds: 5,
      baths: 5,
      sqm: 900,
      amenities: ['Lakeside Lawn access', 'Private Boat Dock', 'Tesla Battery Wall', 'Outdoor Jacuzzi Spa', 'Soundproof Cinema Room', 'Water Filtration System']
    },
    views: {
      front: '/goha_hawassa_front.webp',
      side: '/goha_hawassa_side.webp',
      top: '/goha_hawassa_top.webp'
    },
    description: 'Escape the capital to the beautiful shores of Hawassa. This lakeside home features a private boat jetty, a large green lawn running directly to the water, and a peaceful spa pavilion for the ultimate relaxing weekend.',
    story: "Fall asleep to the sound of Lake Hawassa waves, wake up to a paradise only you can see.",
  },
  {
    id: 'v8',
    type: 'Villas',
    image: '/abay_tana_front.webp',
    title: 'Abay Tana Grand Estate',
    price: '290,000,000 ETB',
    location: 'Tana Shoreline, Bahir Dar',
    tags: ['Tana View', 'Grand Garden', 'Butler Service'],
    features: {
      beds: 8,
      baths: 10,
      sqm: 2100,
      amenities: ['Grand Dining Hall', 'Direct Lake Tana Access', 'Professional Main Kitchen', 'Bespoke Lighting Systems', '24/7 Security Force', 'Rooftop Helipad Access']
    },
    views: {
      front: '/abay_tana_front.webp',
      side: '/abay_tana_side.webp',
      top: '/abay_tana_top.webp'
    },
    description: 'An outstanding palace situated in Bahir Dar on the historic shores of Lake Tana. Includes beautiful expansive mature gardens, a private boat house, a professional service wing, and highly secure private parking.',
    story: "Sail on Lake Tana at sunrise, return to your private jetty by sunset. This is living.",
  },
  {
    id: 'v9',
    type: 'Villas',
    image: '/entoto_mountain_front.webp',
    title: 'Entoto Mountain Villa',
    price: '115,000,000 ETB',
    location: 'Entoto Forest Ridge, Addis Ababa',
    tags: ['Mountain Retreat', 'Forest View', 'Eco-Luxe'],
    features: {
      beds: 5,
      baths: 6,
      sqm: 950,
      amenities: ['Expansive Pine Forest Backyard', 'Panoramic Skyline Views of Addis', 'Detached Traditional Guest Tukul', 'Eco-friendly Rainwater Collection', 'Highland Flower Garden & Footpaths', 'Cozy Stone Fireplace & Cigar Lounge']
    },
    views: {
      front: '/entoto_mountain_front.webp',
      side: '/entoto_mountain_side.webp',
      top: '/entoto_mountain_top.webp'
    },
    description: 'Perched high on the Entoto Mountain Ridge overlooking Addis Ababa. This eco-luxury stone retreat features beautiful traditional thatched roofing, separate round guest cottages (Tukul), cozy stone fireplaces, and lush walking paths winding through the native eucalyptus and pine forest.',
    story: "Wake up to breathtaking views in your v9. This is not just a home—it\'s a statement.",
  },

  // ================= PENTHOUSES (8) =================
  {
    id: 'p1',
    type: 'Penthouses',
    image: '/lalibela_front.webp',
    title: 'Lalibela Heights Penthouse',
    price: '140,000,000 ETB',
    location: 'Bole, Addis Ababa',
    tags: ['New', 'Sky-Pool', 'Skyline View'],
    features: {
      beds: 4,
      baths: 5,
      sqm: 650,
      amenities: ['Private Sky-Pool', '24/7 Concierge Service', 'Private Express Lift', 'Panoramic City Views', 'Wrap-around Balcony', 'Outdoor Sky BBQ Lounge']
    },
    views: {
      front: '/lalibela_front.webp',
      side: '/lalibela_side.webp',
      top: '/lalibela_top.webp'
    },
    description: 'Live high above the capital in Bole’s premier luxury tower. This duplex penthouse features its own heated sky-pool on the balcony, a private express lift, and absolute peace and quiet high above the city.',
    status: '🔴 Just Listed',
    story: "The entire city at your feet. Bole Platinum is not an address — it is a destination.",
  },
  {
    id: 'p2',
    type: 'Penthouses',
    image: '/unity_front.webp',
    title: 'Unity Park Sky Penthouse',
    price: '170,000,000 ETB',
    location: 'Kazanchis Business Zone, Addis Ababa',
    tags: ['Duplex', 'Central', 'Jacuzzi'],
    features: {
      beds: 5,
      baths: 6,
      sqm: 800,
      amenities: ['Double Height Atrium', 'Rooftop Lounge Terrace', 'Private Heated Jacuzzi', 'Integrated Smart Home', 'Acoustic Soundproofing', 'Private Wine Cellar']
    },
    views: {
      front: '/unity_front.webp',
      side: '/unity_side.webp',
      top: '/unity_top.webp'
    },
    description: 'A masterfully crafted double-story loft in Kazanchis. Features large sky-facing windows, warm wood floors, and a gorgeous private rooftop patio with a hot jacuzzi overlooking the central towers.',
    story: "Own the sky above Kazanchis. Every sunset is your private masterpiece.",
  },
  {
    id: 'p3',
    type: 'Penthouses',
    image: '/hora_front.webp',
    title: 'Hora Lake-View Skyvilla',
    price: '160,000,000 ETB',
    location: 'Kirkos, Addis Ababa',
    tags: ['Infinity Pool', 'Cigar Lounge', 'Private Lift'],
    features: {
      beds: 4,
      baths: 4,
      sqm: 720,
      amenities: ['Glass Infinity Pool', 'Cosy Lounge & Bar', 'Express Private Elevators', 'Skyline Viewing Deck', 'Medical Air Filtration', 'His/Hers Walk-in Closets']
    },
    views: {
      front: '/hora_front.webp',
      side: '/hora_side.webp',
      top: '/hora_top.webp'
    },
    description: 'A highly luxurious sky home located in Kirkos. Features an exquisite glass-sided infinity pool on the upper deck, a warm private wood-paneled lounge, and high-speed elevators straight into your living room.',
    story: "From your rooftop, watch the sun paint the Rift Valley gold. Live above it all.",
  },
  {
    id: 'p4',
    type: 'Penthouses',
    image: '/adwa_front.webp',
    title: 'Adwa Victory Loft',
    price: '115,000,000 ETB',
    location: 'Historic Piassa, Addis Ababa',
    tags: ['Heritage', 'Loft', 'Rooftop Gym'],
    features: {
      beds: 3,
      baths: 4,
      sqm: 540,
      amenities: ['Historical Red Brickwork', 'Bespoke Local Furniture', 'Gallery Spotlighting', 'Private Rooftop Gym', 'High-Fidelity Audio System', 'Dual Level Glass Stairs']
    },
    views: {
      front: '/adwa_front.webp',
      side: '/adwa_side.webp',
      top: '/adwa_top.webp'
    },
    description: 'Located in the historic Piassa district. This loft combines beautiful vintage exposed brick walls with modern luxury finishes, a private rooftop fitness studio, and incredible views of Piassa’s warm old streets.',
    story: "History lives in these walls. Piassa heritage meets tomorrow in this extraordinary loft.",
  },
  {
    id: 'p5',
    type: 'Penthouses',
    image: '/semien_front.webp',
    title: 'Semien Skyline Penthouse',
    price: '195,000,000 ETB',
    location: 'Meskel Square, Addis Ababa',
    tags: ['360 Skyline', 'Helipad', 'Smart Glass'],
    features: {
      beds: 5,
      baths: 5,
      sqm: 920,
      amenities: ['360° Skyline Panoramic View', 'Direct Helipad Access', 'Tinting Smart Glass', 'Secured Master Suite', 'Service Concierge Kitchen', 'Private Spa Suite']
    },
    views: {
      front: '/semien_front.webp',
      side: '/semien_side.webp',
      top: '/semien_top.webp'
    },
    description: 'A spectacular glass sanctuary right at Meskel Square. Enjoy complete privacy with soundproof glass walls, electrochromic smart window tinting, a secure master wing, and instant tower helipad access.',
    status: '⏳ Under Offer',
    story: "Helicopters land on your roof. Smart glass dims at your command. Welcome to the future.",
  },
  {
    id: 'p6',
    type: 'Penthouses',
    image: '/axum_front.webp',
    title: 'Axum Obelisk Penthouse',
    price: '230,000,000 ETB',
    location: 'Bole Atlas, Addis Ababa',
    tags: ['Triplex', 'Golf-Putting', 'Sky-elevator'],
    features: {
      beds: 6,
      baths: 8,
      sqm: 1150,
      amenities: ['Three-Level Layout', 'Rooftop Golf Putting Green', 'Addis Finest Private Spa', 'Private Internal Glass Elevator', 'High-security Safe Room', 'Climate-Controlled Lounge']
    },
    views: {
      front: '/axum_front.webp',
      side: '/axum_side.webp',
      top: '/axum_top.webp'
    },
    description: 'An absolute masterpiece spread across three floors in Bole Atlas. Features its own glass lift inside the penthouse, a private rooftop putting green, and a gorgeous private sauna.',
    story: "Three floors of pure indulgence. A putting green in the sky. Addis has never seen this.",
  },
  {
    id: 'p7',
    type: 'Penthouses',
    image: '/nechsar_front.webp',
    title: 'Nech Sar Vista Penthouse',
    price: '98,000,000 ETB',
    location: 'Forty Springs Ridge, Arba Minch',
    tags: ['Nech Sar Vista', 'Lake Abaya View', 'Eco-Luxe'],
    features: {
      beds: 4,
      baths: 4,
      sqm: 680,
      amenities: ['Private Viewing Terrace', 'Eco Solar Power System', 'Thermal Hot Spring Tub', 'Dolby Cinema Lounge', 'Traditional Woodwork', 'CCTV Security Network']
    },
    views: {
      front: '/nechsar_front.webp',
      side: '/nechsar_side.webp',
      top: '/nechsar_top.webp'
    },
    description: 'Perched on the famous Arba Minch cliffs. Offers a stunning view of Nech Sar National Park and the beautiful lakes Abaya and Chamo. Designed with warm local timber and complete with modern solar tech.',
    story: "Nech Sar at dawn. Lake Abaya at dusk. Nature designed this view just for you.",
  },
  {
    id: 'p8',
    type: 'Penthouses',
    image: '/tana_front.webp',
    title: 'Tana Retractable Penthouse',
    price: '190,000,000 ETB',
    location: 'Lideta, Addis Ababa',
    tags: ['Skydome', 'Retractable Glass', 'Lounge'],
    features: {
      beds: 5,
      baths: 6,
      sqm: 850,
      amenities: ['Retractable Glass Roof', 'Private Cinema Loft', 'Modern Entertainment Lounge', 'Fingerprint Safe Room', 'Private Steam Bath', '24/7 Security Patrol']
    },
    views: {
      front: '/tana_front.webp',
      side: '/tana_side.webp',
      top: '/tana_top.webp'
    },
    description: 'Sleep directly under the stars with Lideta’s most unique sky-dome retractable glass roof. Features a spacious private home theater, a fully equipped bar and lounge, and fingerprint-access safety lockers.',
    story: "Sleep under the stars through a retractable glass sky-dome. Lideta will never be the same.",
  },

  // ================= COMMERCIAL (8) =================
  {
    id: 'c1',
    type: 'Commercial',
    image: '/abay_front.webp',
    title: 'Abay Commercial Tower',
    price: '680,000,000 ETB',
    location: 'Kazanchis Commercial Zone, Addis Ababa',
    tags: ['Kazanchis', '15 Floors', 'Fiber Net'],
    features: {
      floors: 15,
      units: 45,
      sqm: 8500,
      amenities: ['Triple-source Power Grid', '120-Car Underground Basement', 'High-Speed Fiber Terminal', 'Triple Height Marble Atrium', 'Tier-III Security Center', 'Executive Conference Hall']
    },
    views: {
      front: '/abay_front.webp',
      side: '/abay_side.webp',
      top: '/abay_top.webp'
    },
    description: 'An ultra-modern commercial building in Kazanchis, ideal for corporate headquarters or banking institutions. Includes triple-source power generators, massive parking, and high-speed fiber lines.',
    status: '🔴 Just Listed',
    story: "Command Bole from your corner office. Where Ethiopian commerce meets global ambition.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c2',
    type: 'Commercial',
    image: '/sheger_center_front.webp',
    title: 'Sheger Business Center',
    price: 'Price on Request', hidePrice: true,
    location: 'Bole Medhanialem, Addis Ababa',
    tags: ['HQ', 'Bole', 'Helipad'],
    features: {
      floors: 20,
      units: 80,
      sqm: 12000,
      amenities: ['Corporate Rooftop Helipad', 'Integrated Tier III Server HQ', 'Energy-Efficient Double Glazing', 'Brutalist Concrete Lobby', 'Smart Card Access Control', 'EV Charging Hub']
    },
    views: {
      front: '/sheger_center_front.webp',
      side: '/sheger_center_side.webp',
      top: '/sheger_center_top.webp'
    },
    description: 'A spectacular 20-story skyscraper in the heart of Bole. Specially optimized for high-tech firms, featuring a professional server room, rooftop helipad, and biometric access controls.',
    status: '🟡 Price on Request',
    story: "Price on request for a reason. This is where billion-birr deals are closed.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c3',
    type: 'Commercial',
    image: '/adey_front.webp',
    title: 'Adey Commercial Mall',
    price: 'Price on Request', hidePrice: true,
    location: 'Bole Atlas, Addis Ababa',
    tags: ['Retail Mall', 'Escalators', 'Atrium'],
    features: {
      floors: 6,
      units: 110,
      sqm: 16500,
      amenities: ['Luxury Glass Sky Atrium', 'Central Multi-Zone VRV AC', 'Heavy-Duty Escalator System', 'Premium Retail Fronts', 'Loading Bay Access', '150-Car Parking Lot']
    },
    views: {
      front: '/adey_front.webp',
      side: '/adey_side.webp',
      top: '/adey_top.webp'
    },
    description: 'Addis Ababa’s premier commercial shopping mall in Bole Atlas. Featuring high-end double height retail fronts, heavy-duty escalators, central multi-zone cooling, and parking for 150 vehicles.',
    status: '🟡 Price on Request',
    story: "The anchor tenants are already here. Your corporate headquarters is waiting.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c4',
    type: 'Commercial',
    image: '/fasil_front.webp',
    title: 'Fasil Commercial Plaza',
    price: '480,000,000 ETB',
    location: 'Sarbet, Addis Ababa',
    tags: ['Sarbet', 'Solar Hybrid', 'Lounge'],
    features: {
      floors: 10,
      units: 30,
      sqm: 6200,
      amenities: ['Panoramic Rooftop Restaurant', 'Hybrid Solar Grid System', 'Biometric Entry Turnstiles', 'VIP Executive Club Lounge', 'Centralized Sprinkler Network', 'High-Speed OTIS Elevators']
    },
    views: {
      front: '/fasil_front.webp',
      side: '/fasil_side.webp',
      top: '/fasil_top.webp'
    },
    description: 'A contemporary business tower in Sarbet. Equipped with a huge rooftop cafeteria overlooking the capital, a hybrid solar generator system, and a warm lobby lounge perfect for client meetings.',
    story: "Dire Dawa is rising. Secure your commercial footprint in Ethiopia\'s next boom city.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c5',
    type: 'Commercial',
    image: '/gadaa_front.webp',
    title: 'Gadaa Business Tower',
    price: '390,000,000 ETB',
    location: 'Gadaa Boulevard, Adama',
    tags: ['Adama Hub', 'Showroom', 'Modern Office'],
    features: {
      floors: 8,
      units: 35,
      sqm: 5800,
      amenities: ['Premium Ground Showroom', 'Heavy Duty Solar Hybrid', 'High-capacity lifts', 'Fibre Internet Mainline', 'VIP meeting suites', 'Secure Cash Vaults']
    },
    views: {
      front: '/gadaa_front.webp',
      side: '/gadaa_side.webp',
      top: '/gadaa_top.webp'
    },
    description: 'A beautiful regional headquarters located in the high-growth trade city of Adama. Includes double height ground showrooms, secure cash vaults, and high-speed lifts, ideal for corporate banking.',
    status: '⏳ Under Offer',
    story: "Eight premium retail floors on CMC Road. The address every brand is fighting for.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c6',
    type: 'Commercial',
    image: '/awash_front.webp',
    title: 'Awash Trade Plaza',
    price: '610,000,000 ETB',
    location: 'CMC Main Road, Addis Ababa',
    tags: ['CMC', 'Retail', 'Metro Link'],
    features: {
      floors: 8,
      units: 40,
      sqm: 7500,
      amenities: ['Direct Metro Station Tunnel', 'Interactive LED Outdoor Wall', 'High-capacity Loading Docks', 'Central Air VRV', 'CCTV Control Suite', 'Underground Parking']
    },
    views: {
      front: '/awash_front.webp',
      side: '/awash_side.webp',
      top: '/awash_top.webp'
    },
    description: 'A premier retail plaza connected directly to the CMC Light Rail Metro. Features an amazing interactive outer LED screen, easy loading bays, and 24/7 security control suites.',
    story: "The tallest mixed-use tower in the Horn of Africa. Own a floor. Own the future.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c7',
    type: 'Commercial',
    image: '/kezira_front.webp',
    title: 'Kezira Trade Plaza',
    price: '420,000,000 ETB',
    location: 'Kezira District, Dire Dawa',
    tags: ['Dire Dawa', 'Trade Zone', 'VIP Lift'],
    features: {
      floors: 9,
      units: 32,
      sqm: 6100,
      amenities: ['Dual Water Reservoirs', 'High-Capacity Generators', 'Custom VIP lifts', 'Fibre-linked Server room', 'Outdoor Café Patio', 'CCTV Security']
    },
    views: {
      front: '/kezira_front.webp',
      side: '/kezira_side.webp',
      top: '/kezira_top.webp'
    },
    description: 'A highly functional commercial tower located in Dire Dawa’s active Kezira trade district. Includes dual backup water wells, powerful generators, and robust fiber connections.',
    story: "Trade flows through Adama. Position your enterprise at the gateway to East Africa.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  },
  {
    id: 'c8',
    type: 'Commercial',
    image: '/unity_corp_front.webp',
    title: 'Unity Corporate Skyscraper',
    price: 'Price on Request', hidePrice: true,
    location: 'Mexico Square, Addis Ababa',
    tags: ['Mexico', 'Skyscraper', 'Vertical Garden'],
    features: {
      floors: 18,
      units: 60,
      sqm: 11000,
      amenities: ['Stunning Glass Vertical Gardens', '150-Seat Executive Amphitheater', 'Dedicated Water Reservoir', '24/7 Security Patrol Unit', 'Triple Generators Power Backup', 'Smart Climate Facade']
    },
    views: {
      front: '/unity_corp_front.webp',
      side: '/unity_corp_side.webp',
      top: '/unity_corp_top.webp'
    },
    description: 'A landmark 18-story corporate skyscraper. Features spectacular vertical sky gardens, a 150-seat executive conference theater, a dedicated backup water reservoir, and 24/7 private security detail.',
    status: '🟡 Price on Request',
    story: "Sky gardens and corporate power. Unity Tower is where empires are built.",
    commercialDetails: {
      leasePriceSqm: '2,500 ETB / m²',
      efficiency: '85%',
      parkingRatio: '1 bay per 50 m²',
      powerBackup: 'Triple-redundant Tier III generators',
      anchorTenants: ['Global Tech Inc.', 'Ethio Investment Bank']
    },
  }
];

const luxuryCollections = [
  {
    id: 'c1',
    name: 'Lakeside Pavilions',
    count: 2,
    image: '/goha_hawassa_front.webp',
    tagline: 'Refined waterfront living along Hawassa and Tana shores',
    propertyIds: ['v7', 'v8'],
    color: '#0284c7'
  },
  {
    id: 'c2',
    name: 'Capital Skylines',
    count: 3,
    image: '/unity_corp_front.webp',
    tagline: 'Modern retail hubs, commercial offices, and soaring penthouses',
    propertyIds: ['c8', 'c6', 'p1'],
    color: '#6366f1'
  },
  {
    id: 'c3',
    name: 'Highland Escapes',
    count: 2,
    image: '/entoto_mountain_front.webp',
    tagline: 'Eco-luxe retreats amidst native pine forests and craters',
    propertyIds: ['v9', 'v4'],
    color: '#059669'
  },
  {
    id: 'c4',
    name: 'Historical Legacy',
    count: 2,
    image: '/taitu_front.webp',
    tagline: 'Grand imperial designs inspired by Ethiopian heritage',
    propertyIds: ['v3', 'c4'],
    color: '#b45309'
  }
];

const PublicDashboard = ({ user: propUser, setUser: propSetUser }) => {
  const navigate = useNavigate();
  const [showLogoModal, setShowLogoModal] = React.useState(false);
  const [activeNav, setActiveNav] = React.useState('Properties');
  const clickCountRef = React.useRef(0);
  const resetTimeoutRef = React.useRef(null);

  // Hidden login modal state (triggered by 3 taps on search bar)
  const [showHiddenLogin, setShowHiddenLogin] = React.useState(false);
  const [hiddenEmail, setHiddenEmail] = React.useState('');
  const [hiddenPassword, setHiddenPassword] = React.useState('');
  const [showHiddenPassword, setShowHiddenPassword] = React.useState(false);
  const [hiddenError, setHiddenError] = React.useState('');
  const [hiddenLoading, setHiddenLoading] = React.useState(false);
  const searchTapRef = React.useRef(0);
  const searchResetRef = React.useRef(null);

  const [localUser, setLocalUser] = React.useState(null);
  const user = propUser || localUser;
  const setUser = propSetUser || setLocalUser;

  React.useEffect(() => {
    if (!propUser) {
      const savedUser = localStorage.getItem('user');
      if (savedUser) {
        setLocalUser(JSON.parse(savedUser));
      }
    }
  }, [propUser]);

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
    navigate('/login');
  };

  const getAvatarColor = (name) => {
    const colors = [
      '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', 
      '#ec4899', '#06b6d4', '#14b8a6', '#6366f1', '#f43f5e'
    ];
    if (!name) return '#8dc63f';
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % colors.length;
    return colors[index];
  };

  const handleAvatarClick = () => {
    if (user) {
      navigate(`/profile/${user.id}`, { state: { edit: true } });
    } else {
      navigate('/login');
    }
  };

  // Dynamic Property State Management
  const [selectedFilter, setSelectedFilter] = React.useState('All');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [priceRange, setPriceRange] = React.useState('All');
  const [bedsFilter, setBedsFilter] = React.useState('All');
  const [locationFilter, setLocationFilter] = React.useState('All');
  const [showInquiryModal, setShowInquiryModal] = React.useState(false);
  const [showBrochureModal, setShowBrochureModal] = React.useState(false);
  const [selectedProperty, setSelectedProperty] = React.useState(null);

  // Elevational views inside the Modal
  const [activeModalView, setActiveModalView] = React.useState('front');

  // Perfect Confirmation Modal state
  const [showSuccessModal, setShowSuccessModal] = React.useState(false);

  // Collections Screen States
  const [selectedCollection, setSelectedCollection] = React.useState(null);

  // Insights Screen States
  const [investmentAmount, setInvestmentAmount] = React.useState(50000000); // 50,000,000 ETB
  const [holdingPeriod, setHoldingPeriod] = React.useState(5); // 5 years
  const [appreciationRate, setAppreciationRate] = React.useState(15); // 15% annual growth

  // Ref for smooth-scrolling to the property grid
  const portfolioRef = React.useRef(null);

  // Sync / Reset Elevational View & preload all 3 perspective views whenever selected property opens
  React.useEffect(() => {
    setActiveModalView('front');
    if (selectedProperty) {
      preloadPropertyViews(selectedProperty);
    }
  }, [selectedProperty]);

  // Warm hero, collection covers, and property card WebP thumbnails right after initial paint
  React.useEffect(() => {
    preloadImage('/hero.webp');
    const warmQueue = [
      ...luxuryCollections.map((c) => c.image),
      ...luxuryProperties.map((p) => p.image)
    ];
    let cancelled = false;
    let cursor = 0;

    const pumpBatch = () => {
      if (cancelled || cursor >= warmQueue.length) return;
      const batchEnd = Math.min(cursor + 4, warmQueue.length);
      for (let i = cursor; i < batchEnd; i++) {
        preloadImage(warmQueue[i]);
      }
      cursor = batchEnd;
      if (cursor < warmQueue.length) {
        if ('requestIdleCallback' in window) {
          window.requestIdleCallback(pumpBatch, { timeout: 600 });
        } else {
          window.setTimeout(pumpBatch, 80);
        }
      }
    };

    const startTimer = window.setTimeout(pumpBatch, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, []);

  // Clean up timeouts on unmount
  React.useEffect(() => {
    return () => {
      if (resetTimeoutRef.current) {
        clearTimeout(resetTimeoutRef.current);
      }
    };
  }, []);

  const handleSearchTripleTap = (e) => {
    if (e) e.stopPropagation();
    if (searchResetRef.current) clearTimeout(searchResetRef.current);
    searchTapRef.current += 1;
    if (searchTapRef.current >= 3) {
      searchTapRef.current = 0;
      if (user && !user.restricted) {
        navigate('/private');
      } else {
        setShowHiddenLogin(true);
      }
    } else {
      searchResetRef.current = setTimeout(() => {
        searchTapRef.current = 0;
      }, 1200);
    }
  };

  const handleHiddenLogin = async () => {
    if (!hiddenEmail || !hiddenPassword) {
      setHiddenError('Please enter your email and password.');
      return;
    }
    setHiddenLoading(true);
    setHiddenError('');
    try {
      const API_BASE = import.meta.env.VITE_API_URL || '';
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: hiddenEmail, password: hiddenPassword })
      });
      const data = await res.json();
      if (!res.ok) {
        setHiddenError(data.error || 'Invalid credentials');
        setHiddenLoading(false);
        return;
      }
      if (data.mfaRequired) {
        localStorage.setItem('pending2FAUserId', data.userId);
        setShowHiddenLogin(false);
        navigate('/verify-2fa');
        return;
      }
      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      setUser(data.user);
      setShowHiddenLogin(false);
      if (!data.user.restricted) {
        navigate('/private');
      }
      // If user is restricted, they stay on public dashboard
    } catch (err) {
      setHiddenError('Connection error. Please try again.');
    }
    setHiddenLoading(false);
  };

  const handleSupportClick = () => {
    if (resetTimeoutRef.current) {
      clearTimeout(resetTimeoutRef.current);
    }

    clickCountRef.current += 1;

    if (clickCountRef.current >= 3) {
      clickCountRef.current = 0;
      navigate('/login');
    } else {
      resetTimeoutRef.current = setTimeout(() => {
        clickCountRef.current = 0;
      }, 1500);
    }
  };

  const handleBookTour = () => {
    // Perfect custom confirmation transition:
    // 1. Close detail modal
    setSelectedProperty(null);
    // 2. Show beautiful custom success screen
    setShowSuccessModal(true);
  };

  const NavItem = ({ icon: Icon, label }) => (
    <div
      onClick={() => setActiveNav(label)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '1rem',
        padding: '0.8rem 1.25rem',
        cursor: 'pointer',
        borderRadius: '12px',
        background: activeNav === label ? '#f1f5f9' : 'transparent',
        color: activeNav === label ? '#0f172a' : '#64748b',
        fontWeight: activeNav === label ? 700 : 500,
        transition: 'all 0.2s',
        marginBottom: '0.5rem'
      }}
    >
      <Icon size={18} />
      <span style={{ fontSize: '0.9rem' }}>{label}</span>
    </div>
  );

  // Re-designed Rich Property Card Component with Stacked Title & Price
  const formatUSD = (priceStr) => {
    if (!priceStr || priceStr.includes('Request')) return null;
    const etbNum = parseInt(priceStr.replace(/,/g, '').replace(' ETB', ''), 10);
    if (isNaN(etbNum)) return null;
    return `~$${Math.round(etbNum / 120).toLocaleString()} USD`;
  };

  const PropertyCard = ({ property, onClick, eager = false, priority = false }) => {
    const { image, title, price, location, tags, type, features, story, status, hidePrice } = property;
    return (
      <motion.div
        whileHover={{ y: -8, scale: 1.01 }}
        onMouseEnter={() => preloadPropertyViews(property)}
        onFocus={() => preloadPropertyViews(property)}
        onClick={onClick}
        style={{
          background: 'white',
          borderRadius: '24px',
          overflow: 'hidden',
          boxShadow: '0 10px 30px rgba(0,0,0,0.05)',
          cursor: 'pointer',
          border: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          height: '100%',
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative'
        }}
      >
        {status && (
          <div style={{
            position: 'absolute',
            top: '1rem',
            left: '1rem',
            zIndex: 10,
            background: 'white',
            padding: '0.4rem 0.8rem',
            borderRadius: '50px',
            fontSize: '0.75rem',
            fontWeight: 800,
            color: '#0f172a',
            boxShadow: '0 4px 10px rgba(0,0,0,0.1)'
          }}>
            {status}
          </div>
        )}
        <div>
          <div style={{ position: 'relative', height: '240px', overflow: 'hidden', background: '#e2e8f0' }}>
            <img
              src={image}
              alt={title}
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              fetchPriority={priority ? 'high' : 'auto'}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </div>

          <div style={{ padding: '1.75rem' }}>
            <div style={{ marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, margin: '0 0 0.4rem 0', color: '#0f172a', lineHeight: '1.3' }}>{title}</h3>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: hidePrice ? '#10b981' : '#0f172a' }}>{price}</div>
              {!hidePrice && formatUSD(price) && (
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b', marginTop: '0.2rem' }}>{formatUSD(price)} (approx.)</div>
              )}
            </div>

            {story && (
              <p style={{ fontSize: '0.9rem', color: '#475569', fontStyle: 'italic', marginBottom: '1rem', lineHeight: '1.4' }}>"{story}"</p>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#64748b', fontSize: '0.85rem', marginBottom: '1.25rem' }}>
              <MapPin size={16} color="#0f172a" />
              <span style={{ fontWeight: 500 }}>{location}</span>
            </div>

            {/* Core Features */}
            <div style={{
              display: 'flex',
              gap: '1rem',
              padding: '0.75rem 0',
              borderTop: '1px solid #f1f5f9',
              borderBottom: '1px solid #f1f5f9',
              marginBottom: '1.25rem',
              color: '#334155',
              fontSize: '0.85rem',
              fontWeight: 600
            }}>
              {type === 'Commercial' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Building size={16} color="#64748b" />
                    <span>{features.floors} Floors</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Layout size={16} color="#64748b" />
                    <span>{features.units} Units</span>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>🛏️ {features.beds} Beds</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>🛁 {features.baths} Baths</span>
                  </div>
                </>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginLeft: 'auto' }}>
                <span>📐 {features.sqm} m²</span>
              </div>
            </div>

            {/* Key Amenities preview */}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {features.amenities.slice(0, 3).map(amenity => (
                <span key={amenity} style={{ background: '#f8fafc', color: '#475569', padding: '0.3rem 0.6rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 600, border: '1px solid #f1f5f9' }}>
                  {amenity}
                </span>
              ))}
              {features.amenities.length > 3 && (
                <span style={{ color: '#94a3b8', fontSize: '0.75rem', fontWeight: 600, padding: '0.3rem' }}>
                  +{features.amenities.length - 3} more
                </span>
              )}
            </div>

          </div>
        </div>

        <div style={{ padding: '0 1.75rem 1.75rem 1.75rem', display: 'flex', gap: '0.75rem' }}>
          <button 
            onClick={(e) => {
              e.stopPropagation();
              onClick();
            }}
            style={{
              flex: 1,
              padding: '0.85rem',
              background: 'transparent',
              color: '#0f172a',
              border: '1px solid #0f172a',
              borderRadius: '12px',
              fontWeight: 700,
              fontSize: '0.85rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.2s'
            }}>
            Details
          </button>
          <button 
            onClick={(e) => {
              e.stopPropagation();
              setSelectedProperty(property);
              setShowInquiryModal(true);
            }}
            style={{
              flex: 1,
              padding: '0.85rem',
              background: '#0f172a',
              color: 'white',
              border: 'none',
              borderRadius: '12px',
              fontWeight: 700,
              fontSize: '0.85rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background 0.2s'
          }}>
            Inquire Now
          </button>
        </div>

      </motion.div>
    );
  };

  // Filter properties dynamically
  const parsePrice = (priceStr) => {
    if (!priceStr || priceStr.includes('Request')) return 0;
    return parseInt(priceStr.replace(/,/g, '').replace(' ETB', ''), 10);
  };

  const filteredProperties = luxuryProperties.filter(p => {
    if (selectedFilter !== 'All' && p.type !== selectedFilter) return false;
    
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      if (!p.title.toLowerCase().includes(query) && 
          !p.location.toLowerCase().includes(query) && 
          !p.tags.some(t => t.toLowerCase().includes(query))) return false;
    }
    
    if (priceRange !== 'All') {
      const priceNum = parsePrice(p.price);
      if (priceRange === 'under-150M' && priceNum >= 150000000) return false;
      if (priceRange === '150M-300M' && (priceNum < 150000000 || priceNum > 300000000)) return false;
      if (priceRange === '300M-600M' && (priceNum < 300000000 || priceNum > 600000000)) return false;
      if (priceRange === 'above-600M' && priceNum <= 600000000) return false;
    }
    
    if (bedsFilter !== 'All' && p.type !== 'Commercial') {
      const beds = p.features.beds;
      if (bedsFilter === '3' && beds !== 3) return false;
      if (bedsFilter === '4' && beds !== 4) return false;
      if (bedsFilter === '5' && beds !== 5) return false;
      if (bedsFilter === '6+' && beds < 6) return false;
    }
    
    if (locationFilter !== 'All' && !p.location.includes(locationFilter)) return false;
    
    return true;
  });

  return (
    <div className="public-dashboard-container" style={{ display: 'flex', minHeight: '100vh', background: '#f8fafc', color: '#1e293b', overflowX: 'hidden', width: '100%', maxWidth: '100vw' }}>
      <style>{`
        .mobile-ethio-header { display: none !important; }
        @media (max-width: 768px) {
          .mobile-ethio-header { display: flex !important; }
          .public-dashboard-container { flex-direction: column !important; }
          .public-sidebar { display: none !important; }
          .public-main { padding: 1rem !important; }
          .public-header { flex-direction: column !important; gap: 1rem !important; align-items: stretch !important; margin-bottom: 1.5rem !important; }
          .public-search-wrapper { width: 100% !important; max-width: 100% !important; }
          .footer-grid { grid-template-columns: 1fr !important; gap: 2rem !important; }
          .insights-grid { grid-template-columns: 1fr !important; }
          .details-specs-grid { grid-template-columns: 1fr 1fr !important; }
          .calc-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>

      {/* Sidebar */}
      <aside className="public-sidebar" style={{
        width: '280px',
        background: 'white',
        borderRight: '1px solid #e2e8f0',
        padding: '2rem 1.5rem',
        display: 'flex',
        flexDirection: 'column',
        position: 'sticky',
        top: 0,
        height: '100vh'
      }}>
        <div 
          onClick={handleSupportClick}
          style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '3rem', cursor: 'pointer', userSelect: 'none' }}
        >
          <div style={{ width: '38px', height: '38px', background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fbbf24', fontWeight: 900, fontSize: '1.2rem', boxShadow: '0 4px 10px rgba(15,23,42,0.15)' }}>E</div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontWeight: 900, fontSize: '1.1rem', letterSpacing: '1px', color: '#0f172a', lineHeight: 1.1 }}>ETHIO LUXURY</span>
            <span style={{ fontSize: '0.65rem', color: '#94a3b8', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>ESTATES & CONCIERGE</span>
          </div>
        </div>

        <nav style={{ flex: 1 }}>
          <NavItem icon={Home} label="Properties" />
          <NavItem icon={Layout} label="Collections" />
          <NavItem icon={TrendingUp} label="Insights" />
        </nav>

        <div style={{ marginTop: 'auto', height: '80px', width: '100%' }} />
      </aside>

      {/* Main Content */}
      <main className="public-main" style={{ flex: 1, padding: '2rem 4rem', maxWidth: '1400px', margin: '0 auto' }}>

        {/* Dedicated Mobile Header Bar — Prominent ETHIO LUXURY branding on Mobile */}
        <div className="mobile-ethio-header" style={{
          display: 'none',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.75rem 0.25rem 1.25rem 0.25rem',
          marginBottom: '1rem',
          borderBottom: '1px solid #e2e8f0',
          width: '100%'
        }}>
          <div 
            onClick={handleSupportClick}
            style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', cursor: 'pointer', userSelect: 'none' }}
          >
            <div style={{ 
              width: '40px', 
              height: '40px', 
              background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', 
              borderRadius: '10px', 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center', 
              color: '#fbbf24', 
              fontWeight: 900,
              fontSize: '1.25rem',
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.2)',
              border: '1px solid rgba(251, 191, 36, 0.3)'
            }}>
              E
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ fontWeight: 900, fontSize: '1.25rem', letterSpacing: '1px', color: '#0f172a', lineHeight: 1.1 }}>
                  ETHIO LUXURY
                </span>
                <span style={{ background: '#fef3c7', color: '#b45309', fontSize: '0.65rem', fontWeight: 800, padding: '2px 6px', borderRadius: '4px', letterSpacing: '0.5px' }}>
                  VIP
                </span>
              </div>
              <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                Exclusive Properties • Addis Ababa
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {user ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <div 
                  onClick={handleAvatarClick}
                  style={{ 
                    width: '36px', 
                    height: '36px', 
                    borderRadius: '50%', 
                    background: getAvatarColor(user.nickname || user.email),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'white',
                    fontWeight: 700,
                    fontSize: '1rem',
                    cursor: 'pointer',
                    overflow: 'hidden'
                  }}
                >
                  {user.profile_picture ? (
                    <img src={user.profile_picture} alt="Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    (user.nickname || user.email || 'U').charAt(0).toUpperCase()
                  )}
                </div>
                <button 
                  onClick={handleLogout}
                  style={{
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '0.45rem',
                    color: '#ef4444',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                  title="Logout"
                >
                  <LogOut size={16} />
                </button>
              </div>
            ) : (
              <a 
                href="https://wa.me/qr/E4DFLRL5BK54I1" 
                target="_blank" 
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  background: '#25D366',
                  color: 'white',
                  padding: '0.5rem 0.9rem',
                  borderRadius: '50px',
                  fontWeight: 700,
                  fontSize: '0.75rem',
                  textDecoration: 'none',
                  boxShadow: '0 2px 8px rgba(37, 211, 102, 0.25)'
                }}
              >
                <MessageCircle size={14} /> VIP Concierge
              </a>
            )}
          </div>
        </div>

        {/* Header Area */}
        <div className="public-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3rem', flexWrap: 'wrap', gap: '1rem' }}>
          <div
            className="public-search-wrapper"
            style={{ position: 'relative', width: '100%', maxWidth: '400px' }}
            onClick={handleSearchTripleTap}
          >
            <Search size={18} color="#94a3b8" style={{ position: 'absolute', left: '1.25rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input
              type="text"
              placeholder="Search estates, locations..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClick={handleSearchTripleTap}
              style={{ width: '100%', padding: '0.85rem 1rem 0.85rem 3.5rem', borderRadius: '50px', border: '1px solid #e2e8f0', background: 'white', outline: 'none', fontSize: '0.9rem', cursor: 'text', touchAction: 'manipulation' }}
            />
          </div>
          <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'center' }}>
            {user && (
              <>
                <button 
                  onClick={handleLogout}
                  style={{
                    background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.2)',
                    borderRadius: '12px',
                    padding: '0.6rem 1.1rem',
                    color: '#ef4444',
                    fontWeight: 600,
                    fontSize: '0.85rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    boxShadow: '0 2px 8px rgba(239, 68, 68, 0.05)'
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#ef4444'; e.currentTarget.style.color = 'white'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'rgba(239, 68, 68, 0.08)'; e.currentTarget.style.color = '#ef4444'; }}
                >
                  <LogOut size={16} /> Logout
                </button>
                <div 
                  onClick={handleAvatarClick}
                  style={{ 
                    width: '44px', 
                    height: '44px', 
                    borderRadius: '50%', 
                    background: getAvatarColor(user.nickname || user.email),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'white',
                    fontWeight: 700,
                    fontSize: '1.15rem',
                    cursor: 'pointer',
                    userSelect: 'none',
                    boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
                    transition: 'all 0.2s ease',
                    overflow: 'hidden'
                  }}
                  onMouseEnter={e => { e.currentTarget.style.transform = 'scale(1.06)'; e.currentTarget.style.boxShadow = '0 6px 15px rgba(0,0,0,0.15)'; }}
                  onMouseLeave={e => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.1)'; }}
                >
                  {user.profile_picture ? (
                    <img src={user.profile_picture} alt="Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    (user.nickname || user.email).charAt(0).toUpperCase()
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {activeNav === 'Properties' && (
          <>
            {/* Hero Section (no initial fade delay, preloaded WebP + inline LQIP backdrop) */}
            <div
              style={{
                position: 'relative',
                height: '480px',
                borderRadius: '32px',
                overflow: 'hidden',
                marginBottom: '4rem',
                backgroundColor: '#0f172a',
                backgroundImage: HERO_LQIP_BG,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                boxShadow: '0 20px 50px rgba(0,0,0,0.1)'
              }}
            >
              <img
                src="/hero.webp"
                alt="Luxury Villa"
                loading="eager"
                decoding="sync"
                fetchPriority="high"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              <div style={{
                position: 'absolute',
                inset: 0,
                background: 'linear-gradient(to top, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.2) 50%, transparent 100%)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                padding: '4rem'
              }}>
                <span style={{ color: '#fbbf24', fontSize: '0.9rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '4px', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Sparkles size={16} color="#fbbf24" /> EXCELLENCE IN REAL ESTATE
                </span>
                <h1 style={{ color: 'white', fontSize: '4.2rem', fontWeight: 900, margin: '0 0 1.5rem', lineHeight: 1.1 }}>
                  ETHIO LUXURY <br /> Management
                </h1>
                <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '1.1rem', maxWidth: '500px', margin: '0 0 2rem', lineHeight: 1.6 }}>
                  Manage and explore the most prestigious real estate portfolio in Ethiopia & the Horn of Africa.
                </p>
                <div style={{ display: 'flex', gap: '1.5rem' }}>
                  <button
                    onClick={() => portfolioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                    style={{ padding: '1rem 2.5rem', background: 'white', color: '#0f172a', border: 'none', borderRadius: '50px', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.75rem' }}
                  >
                    Explore Portfolio <ArrowRight size={18} />
                  </button>
                </div>
              </div>
            </div>

            {/* "Why Trust Us" Trust Banner */}
            <div className="ermias-trust-banner" style={{ background: '#0f172a', borderRadius: '32px', color: 'white', marginBottom: '4rem', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', width: '100%', maxWidth: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
              <div style={{ maxWidth: '400px' }}>
                <span style={{ color: '#10b981', fontSize: '0.85rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '2px' }}>Ermias & Partners</span>
                <h2 style={{ fontSize: '2rem', fontWeight: 900, margin: '0.5rem 0 1rem', lineHeight: '1.2' }}>The Standard for Luxury in Ethiopia</h2>
                <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: '1.6', margin: 0 }}>We are the leading licensed luxury brokerage in Addis Ababa. Handling the most prestigious assets for discerning global clients.</p>
                <a href="https://wa.me/qr/E4DFLRL5BK54I1" target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: '#25D366', color: 'white', padding: '0.75rem 1.5rem', borderRadius: '50px', fontWeight: 800, fontSize: '0.9rem', textDecoration: 'none', marginTop: '1.5rem', transition: 'all 0.2s' }}>
                  <MessageCircle size={18} /> Chat on WhatsApp
                </a>
              </div>
              <div className="ermias-trust-stats" style={{ display: 'flex' }}>
                <div>
                  <div style={{ fontSize: '2.5rem', fontWeight: 900, color: '#10b981' }}>15+</div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>Years in Business</div>
                </div>
                <div>
                  <div style={{ fontSize: '2.5rem', fontWeight: 900, color: '#10b981' }}>250+</div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>VIP Transactions</div>
                </div>
                <div>
                  <div style={{ fontSize: '2.5rem', fontWeight: 900, color: '#10b981' }}>100%</div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>Confidentiality</div>
                </div>
              </div>
            </div>

            {/* Property Grid Header & Advanced Filters (Sticky) */}
            <div ref={portfolioRef} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginBottom: '2.5rem', position: 'sticky', top: 0, zIndex: 40, background: '#f8fafc', padding: '1rem 0' }}>
              <div className="property-grid-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                <h2 style={{ fontSize: '2rem', fontWeight: 800, margin: 0, color: '#0f172a' }}>Featured Estates</h2>
                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                  {['All', 'Villas', 'Penthouses', 'Commercial'].map(filter => (
                    <button
                      key={filter}
                      onClick={() => setSelectedFilter(filter)}
                      style={{
                        padding: '0.6rem 1.25rem',
                        borderRadius: '50px',
                        border: '1px solid #e2e8f0',
                        background: selectedFilter === filter ? '#0f172a' : 'white',
                        color: selectedFilter === filter ? 'white' : '#64748b',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor: 'pointer',
                        transition: 'all 0.2s'
                      }}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>
              
              {/* Advanced Filter Bar */}
              <div style={{ display: 'flex', gap: '1rem', padding: '1rem', background: 'white', borderRadius: '16px', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                <select value={priceRange} onChange={(e) => setPriceRange(e.target.value)} style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: '1px solid #e2e8f0', outline: 'none', color: '#475569', fontWeight: 600 }}>
                  <option value="All">All Prices</option>
                  <option value="under-150M">Under 150M ETB</option>
                  <option value="150M-300M">150M - 300M ETB</option>
                  <option value="300M-600M">300M - 600M ETB</option>
                  <option value="above-600M">Above 600M ETB</option>
                </select>
                
                {selectedFilter !== 'Commercial' && (
                  <select value={bedsFilter} onChange={(e) => setBedsFilter(e.target.value)} style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: '1px solid #e2e8f0', outline: 'none', color: '#475569', fontWeight: 600 }}>
                    <option value="All">All Bedrooms</option>
                    <option value="3">3 Beds</option>
                    <option value="4">4 Beds</option>
                    <option value="5">5 Beds</option>
                    <option value="6+">6+ Beds</option>
                  </select>
                )}
                
                <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: '1px solid #e2e8f0', outline: 'none', color: '#475569', fontWeight: 600 }}>
                  <option value="All">All Locations</option>
                  <option value="Bole">Bole</option>
                  <option value="Sarbet">Sarbet</option>
                  <option value="CMC">CMC</option>
                  <option value="Entoto">Entoto</option>
                  <option value="Bishoftu">Bishoftu</option>
                  <option value="Hawassa">Hawassa</option>
                  <option value="Bahir Dar">Bahir Dar</option>
                  <option value="Kazanchis">Kazanchis</option>
                  <option value="Piassa">Piassa</option>
                  <option value="Arba Minch">Arba Minch</option>
                  <option value="Dire Dawa">Dire Dawa</option>
                  <option value="Adama">Adama</option>
                </select>
              </div>
            </div>

            {/* Property Grid */}
            <div className="property-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '3rem', marginBottom: '4rem' }}>
              {filteredProperties.map((property, idx) => (
                <PropertyCard
                  key={property.id}
                  property={property}
                  eager={idx < 6}
                  priority={idx < 3}
                  onClick={() => setSelectedProperty(property)}
                />
              ))}
            </div>

            {/* Why Trust Us Section */}
            <div style={{ background: 'white', borderRadius: '24px', padding: '2rem 1.5rem', marginBottom: '2rem', border: '1px solid #e2e8f0', boxShadow: '0 4px 15px rgba(0,0,0,0.05)' }}>
              <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
                <div style={{ color: '#10b981', fontSize: '0.85rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '0.5rem' }}>Why Trust Us</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 600, color: '#0f172a', margin: '0' }}>Trust isn't given — it's earned. We've earned it.</div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> A Decade of Excellence</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>10 years. Countless legacies. Zero shortcuts.</p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> Proven Track Record</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>180+ deals closed. Results speak louder.</p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> Global Reach, Local Roots</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>World-class reach. Ethiopian heart.</p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> 100% Legally Compliant</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>Every deal. By the book. No exceptions.</p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> Full-Cycle Concierge</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>We stay long after the sale.</p>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}><span style={{ fontSize: '1.1rem' }}>✅</span> Built on Referrals</h3>
                  <p style={{ color: '#64748b', fontSize: '0.85rem', lineHeight: '1.4', margin: 0 }}>Our best ads? Our happy clients.</p>
                </div>
              </div>
            </div>
          </>
        )}

        {activeNav === 'Collections' && (
          <div>
            {selectedCollection === null ? (
              <>
                <div style={{ marginBottom: '3rem' }}>
                  <h2 style={{ fontSize: '2.5rem', fontWeight: 900, color: '#0f172a', margin: '0 0 0.5rem' }}>Curated Collections</h2>
                  <p style={{ color: '#64748b', fontSize: '1.05rem', margin: 0 }}>Explore handpicked groups of our most prestigious estates tailored to unique lifestyles.</p>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', gap: '2.5rem', marginBottom: '4rem' }}>
                  {luxuryCollections.map(collection => (
                    <motion.div
                      key={collection.id}
                      whileHover={{ y: -8, scale: 1.01 }}
                      onClick={() => setSelectedCollection(collection)}
                      style={{
                        background: 'white',
                        borderRadius: '24px',
                        overflow: 'hidden',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.05)',
                        cursor: 'pointer',
                        border: '1px solid #e2e8f0',
                        display: 'flex',
                        flexDirection: 'column',
                        height: '420px',
                        position: 'relative'
                      }}
                    >
                      <div style={{ position: 'relative', height: '240px', overflow: 'hidden', background: '#e2e8f0' }}>
                        <img src={collection.image} alt={collection.name} loading="eager" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        <div style={{
                          position: 'absolute',
                          top: '1.25rem',
                          right: '1.25rem',
                          background: 'white',
                          padding: '0.4rem 1rem',
                          borderRadius: '50px',
                          fontSize: '0.75rem',
                          fontWeight: 800,
                          color: collection.color,
                          boxShadow: '0 4px 6px rgba(0,0,0,0.05)'
                        }}>
                          {collection.count} Properties
                        </div>
                      </div>

                      <div style={{ padding: '1.75rem', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                        <div>
                          <h3 style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0f172a', margin: '0 0 0.5rem' }}>{collection.name}</h3>
                          <p style={{ color: '#64748b', fontSize: '0.9rem', lineHeight: '1.5', margin: 0 }}>{collection.tagline}</p>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: collection.color, fontWeight: 800, fontSize: '0.85rem' }}>
                          Explore Collection <ArrowRight size={16} />
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '2rem' }}>
                  <button
                    onClick={() => setSelectedCollection(null)}
                    style={{
                      padding: '0.6rem 1.25rem',
                      borderRadius: '50px',
                      border: '1px solid #e2e8f0',
                      background: 'white',
                      color: '#64748b',
                      fontWeight: 700,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    ← Back to Collections
                  </button>
                </div>

                <div style={{ marginBottom: '3rem' }}>
                  <span style={{ color: selectedCollection.color, fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px' }}>Curated Grouping</span>
                  <h2 style={{ fontSize: '2.5rem', fontWeight: 900, color: '#0f172a', margin: '0.5rem 0' }}>{selectedCollection.name}</h2>
                  <p style={{ color: '#64748b', fontSize: '1.05rem', margin: 0 }}>{selectedCollection.tagline}</p>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '3rem', marginBottom: '4rem' }}>
                  {luxuryProperties
                    .filter(p => selectedCollection.propertyIds.includes(p.id))
                    .map((property, idx) => (
                      <PropertyCard
                        key={property.id}
                        property={property}
                        eager={idx < 6}
                        priority={idx < 3}
                        onClick={() => setSelectedProperty(property)}
                      />
                    ))}
                </div>
              </>
            )}
          </div>
        )}

        {activeNav === 'Insights' && (
          <div>
            <div style={{ marginBottom: '3rem' }}>
              <h2 style={{ fontSize: '2.5rem', fontWeight: 900, color: '#0f172a', margin: '0 0 0.5rem' }}>Portfolio Insights</h2>
              <p style={{ color: '#64748b', fontSize: '1.05rem', margin: 0 }}>Real-time market analytics, valuation trackers, and holding return calculators for Ethiopian prime real estate.</p>
            </div>

            {/* Insights Market Indicator Grid */}
            <div className="insights-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '2rem', marginBottom: '4rem' }}>
              {[
                { title: 'Average Portfolio Price', value: '285,000,000 ETB', trend: '+12.4% this quarter', desc: 'Reflects high-growth premium residential developments across Bole, CMC, and Hawassa.' },
                { title: 'Year-on-Year Growth', value: '18.2%', trend: '+3.1% YoY', desc: 'Driven by robust international corporate leasing demand and premium land valuation spikes.' },
                { title: 'Estimated Rental Yield', value: '8.5%', trend: 'Stable Yield', desc: 'Standard average yield across prime diplomatic residential properties and corporate towers.' }
              ].map((indicator, idx) => (
                <div
                  key={idx}
                  style={{
                    background: 'white',
                    padding: '2rem',
                    borderRadius: '24px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.02)'
                  }}
                >
                  <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{indicator.title}</span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '1rem', margin: '0.75rem 0' }}>
                    <span style={{ fontSize: '1.85rem', fontWeight: 900, color: '#0f172a' }}>{indicator.value}</span>
                    <span style={{ background: '#f0fdf4', color: '#16a34a', padding: '0.2rem 0.6rem', borderRadius: '50px', fontSize: '0.75rem', fontWeight: 800 }}>{indicator.trend}</span>
                  </div>
                  <p style={{ color: '#64748b', fontSize: '0.8rem', lineHeight: '1.5', margin: 0 }}>{indicator.desc}</p>
                </div>
              ))}
            </div>

            {/* Interactive Investment Appreciation Calculator */}
            <div style={{
              background: 'white',
              borderRadius: '32px',
              border: '1px solid #e2e8f0',
              padding: '3rem',
              boxShadow: '0 10px 40px rgba(0,0,0,0.03)',
              marginBottom: '4rem'
            }}>
              <h3 style={{ fontSize: '1.75rem', fontWeight: 900, color: '#0f172a', margin: '0 0 1.5rem' }}>Holding Valuation Calculator</h3>

              <div className="calc-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4rem' }}>
                {/* Sliders Input Area */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', fontSize: '0.9rem', fontWeight: 700, color: '#334155' }}>
                      <span>Initial Investment (ETB)</span>
                      <span style={{ color: '#0284c7' }}>{(investmentAmount / 1000000).toFixed(0)}M ETB</span>
                    </div>
                    <input
                      type="range"
                      min="10"
                      max="500"
                      step="5"
                      value={investmentAmount / 1000000}
                      onChange={e => setInvestmentAmount(Number(e.target.value) * 1000000)}
                      style={{ width: '100%', height: '6px', borderRadius: '3px', background: '#cbd5e1', outline: 'none', cursor: 'pointer' }}
                    />
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', fontSize: '0.9rem', fontWeight: 700, color: '#334155' }}>
                      <span>Holding Period</span>
                      <span style={{ color: '#0284c7' }}>{holdingPeriod} Years</span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="15"
                      step="1"
                      value={holdingPeriod}
                      onChange={e => setHoldingPeriod(Number(e.target.value))}
                      style={{ width: '100%', height: '6px', borderRadius: '3px', background: '#cbd5e1', outline: 'none', cursor: 'pointer' }}
                    />
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', fontSize: '0.9rem', fontWeight: 700, color: '#334155' }}>
                      <span>Expected Annual Appreciation (%)</span>
                      <span style={{ color: '#0284c7' }}>{appreciationRate}%</span>
                    </div>
                    <input
                      type="range"
                      min="5"
                      max="25"
                      step="1"
                      value={appreciationRate}
                      onChange={e => setAppreciationRate(Number(e.target.value))}
                      style={{ width: '100%', height: '6px', borderRadius: '3px', background: '#cbd5e1', outline: 'none', cursor: 'pointer' }}
                    />
                  </div>
                </div>

                {/* Live Output Valuation Display */}
                <div style={{ background: '#f8fafc', padding: '2.5rem', borderRadius: '24px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Projected Future Valuation</span>
                    <div style={{ fontSize: '2.25rem', fontWeight: 900, color: '#0f172a', margin: '0.5rem 0' }}>
                      {Math.round(investmentAmount * Math.pow(1 + (appreciationRate / 100), holdingPeriod)).toLocaleString()} ETB
                    </div>
                  </div>

                  <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '1.5rem', marginTop: '1.5rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
                    <div>
                      <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Net Capital Gain</span>
                      <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#16a34a', marginTop: '0.25rem' }}>
                        +{Math.round((investmentAmount * Math.pow(1 + (appreciationRate / 100), holdingPeriod)) - investmentAmount).toLocaleString()} ETB
                      </div>
                    </div>
                    <div>
                      <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Est. Annual Rental Yield</span>
                      <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', marginTop: '0.25rem' }}>
                        {Math.round((investmentAmount * Math.pow(1 + (appreciationRate / 100), holdingPeriod)) * 0.085).toLocaleString()} ETB
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Market News Bulletins */}
            <div style={{ background: '#f8fafc', borderRadius: '24px', border: '1px solid #e2e8f0', padding: '2.5rem' }}>
              <h4 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', marginBottom: '1.5rem' }}>Real Estate Editorial Bulletins</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {[
                  { tag: 'infrastructure', headline: 'CMC LRT Expansion corridor triggers premium retail rental growth of 22%', date: 'May 15, 2026' },
                  { tag: 'tourism & leisure', headline: 'Entoto forest green developments spur high demand for premium timber-framed eco-villas', date: 'May 12, 2026' },
                  { tag: 'regional centers', headline: 'Adama trade corridor corporate headquarters occupancy levels touch historic high of 94%', date: 'May 08, 2026' }
                ].map((item, idx) => (
                  <div key={idx} style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ background: '#f1f5f9', color: '#475569', padding: '0.2rem 0.6rem', borderRadius: '4px', fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', display: 'inline-block', marginBottom: '0.5rem' }}>{item.tag}</span>
                      <h5 style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>{item.headline}</h5>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>{item.date}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      {/* Property Detail Modal overlay */}
      {selectedProperty && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.6)',
          backdropFilter: 'blur(16px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '2rem'
        }} onClick={() => setSelectedProperty(null)}>
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 30 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            style={{
              background: 'white',
              width: '100%',
              maxWidth: '800px',
              maxHeight: '90vh',
              borderRadius: '32px',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
              border: '1px solid #e2e8f0',
              position: 'relative'
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* Dynamic perspective header view with smooth opacity swap */}
            <div style={{ position: 'relative', height: '360px', overflow: 'hidden', background: '#0f172a' }}>
              <img
                src={selectedProperty.views[activeModalView]}
                alt={selectedProperty.title}
                loading="eager"
                decoding="sync"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(15,23,42,0.85) 0%, transparent 60%)' }} />
              <button
                onClick={() => setSelectedProperty(null)}
                style={{
                  position: 'absolute',
                  top: '1.5rem',
                  right: '1.5rem',
                  width: '44px',
                  height: '44px',
                  borderRadius: '50%',
                  background: 'white',
                  border: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  fontWeight: 900,
                  fontSize: '1rem',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                  zIndex: 10
                }}
              >
                ✕
              </button>

              <div style={{ position: 'absolute', bottom: '2rem', left: '2rem', right: '2rem' }}>
                <span style={{ background: '#10b981', color: 'white', padding: '0.4rem 1rem', borderRadius: '50px', fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px', display: 'inline-block', marginBottom: '0.75rem' }}>{selectedProperty.type}</span>
                <h2 style={{ color: 'white', fontSize: '2.25rem', fontWeight: 900, margin: 0, textShadow: '0 2px 4px rgba(0,0,0,0.2)' }}>{selectedProperty.title}</h2>
              </div>
            </div>

            {/* Interactive front/side/top view elevation selector (Compact Chips) */}
            <div style={{
              display: 'flex',
              gap: '0.75rem',
              padding: '1.25rem 2.5rem 0.5rem',
              background: 'white',
              flexWrap: 'wrap',
              borderBottom: '1px solid #f1f5f9'
            }}>
              {[
                { key: 'front', label: 'Front View' },
                { key: 'side', label: 'Side View' },
                { key: 'top', label: 'Top View' }
              ].map(view => (
                <button
                  key={view.key}
                  onClick={() => setActiveModalView(view.key)}
                  style={{
                    padding: '0.5rem 1rem',
                    borderRadius: '50px',
                    border: '1px solid',
                    borderColor: activeModalView === view.key ? '#0f172a' : '#e2e8f0',
                    background: activeModalView === view.key ? '#0f172a' : 'white',
                    color: activeModalView === view.key ? 'white' : '#64748b',
                    cursor: 'pointer',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    transition: 'all 0.2s',
                  }}
                >
                  {view.label}
                </button>
              ))}
            </div>

            <div style={{ padding: '1.5rem 2.5rem 2.5rem' }} className="modal-details-panel">
              {/* Location */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#475569', fontSize: '0.9rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                <MapPin size={16} color="#0f172a" style={{ flexShrink: 0 }} />
                <span style={{ fontWeight: 600 }}>{selectedProperty.location}</span>
                <span style={{ color: '#cbd5e1', display: 'none', '@media (min-width: 400px)': { display: 'inline' } }}>—</span>
                <span style={{ fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', fontSize: '0.8rem' }}>Prestigious District</span>
              </div>

              {/* Price */}
              <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div style={{ fontSize: 'clamp(1.5rem, 5vw, 2.25rem)', fontWeight: 900, color: '#0f172a', wordBreak: 'break-word' }}>{selectedProperty.price}</div>
                <div style={{ fontSize: '0.75rem', color: '#10b981', fontWeight: 800, textTransform: 'uppercase', padding: '0.2rem 0.5rem', background: '#f0fdf4', borderRadius: '4px' }}>Est. Market Value</div>
              </div>

              {/* Specs Grid - Tight Row */}
              <div style={{ display: 'flex', gap: '1.5rem', background: '#f8fafc', padding: '1rem 1.25rem', borderRadius: '12px', marginBottom: '2rem', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                {selectedProperty.type === 'Commercial' ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                      <span style={{ color: '#64748b', fontSize: '0.8rem', textTransform: 'uppercase' }}>Rate:</span> {selectedProperty.commercialDetails?.leasePriceSqm || 'On Request'}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                      <span style={{ color: '#64748b', fontSize: '0.8rem', textTransform: 'uppercase' }}>Eff:</span> {selectedProperty.commercialDetails?.efficiency || 'N/A'}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>
                      🛏️ {selectedProperty.features.beds} Beds
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>
                      🛁 {selectedProperty.features.baths} Baths
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '1rem', fontWeight: 800, color: '#0f172a', marginLeft: selectedProperty.type === 'Commercial' ? '0' : 'auto' }}>
                  📐 {selectedProperty.features.sqm} m²
                </div>
              </div>

              {/* Description */}
              <div style={{ marginBottom: '2.5rem' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', marginBottom: '0.75rem' }}>Estate Overview</h3>
                {selectedProperty.story && (
                  <p style={{ color: '#0f172a', fontSize: '1.05rem', fontStyle: 'italic', fontWeight: 600, marginBottom: '1rem', borderLeft: '4px solid #10b981', paddingLeft: '1rem' }}>
                    "{selectedProperty.story}"
                  </p>
                )}
                <p style={{ color: '#475569', fontSize: '0.95rem', lineHeight: '1.7', margin: 0 }}>
                  {selectedProperty.description}
                </p>
              </div>

              {/* Luxury Amenities */}
              <div style={{ marginBottom: '2.5rem' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', marginBottom: '1rem' }}>Bespoke Property Features</h3>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                  {selectedProperty.features.amenities.map(amenity => (
                    <div key={amenity} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.95rem', color: '#334155', fontWeight: 500 }}>
                      <span style={{ color: '#10b981', fontWeight: 'bold' }}>✓</span>
                      <span>{amenity}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* CTA Button */}
              <button
                onClick={() => setShowInquiryModal(true)}
                style={{
                  width: '100%',
                  padding: '1.1rem',
                  background: '#0f172a',
                  color: 'white',
                  border: 'none',
                  borderRadius: '16px',
                  fontWeight: 800,
                  fontSize: '1rem',
                  cursor: 'pointer',
                  boxShadow: '0 10px 25px rgba(15,23,42,0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.75rem'
                }}
              >
                Schedule Private VIP Tour <ArrowRight size={20} />
              </button>

            </div>
          </motion.div>
        </div>
      )}

      {/* Re-designed perfect custom Success Modal overlay */}
      {showSuccessModal && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(16px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          padding: '2rem'
        }} onClick={() => setShowSuccessModal(false)}>
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            style={{
              background: 'white',
              width: '100%',
              maxWidth: '440px',
              borderRadius: '28px',
              padding: '2.5rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              textAlign: 'center',
              border: '1px solid #e2e8f0',
              position: 'relative'
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* Success Checkmark Ring */}
            <div style={{
              width: '72px',
              height: '72px',
              borderRadius: '50%',
              background: '#f0fdf4',
              border: '2px solid #bbf7d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#16a34a',
              margin: '0 auto 1.5rem'
            }}>
              <CheckCircle size={40} />
            </div>

            <h3 style={{
              margin: '0 0 0.75rem',
              fontSize: '1.5rem',
              fontWeight: 800,
              color: '#0f172a'
            }}>
              Inquiry Confirmed!
            </h3>

            <p style={{
              color: '#64748b',
              lineHeight: '1.6',
              marginBottom: '2rem',
              fontSize: '0.95rem',
              fontWeight: 500
            }}>
              Thank you for choosing EthioLuxury. A dedicated VIP Concierge Manager has received your request and will contact you directly within the hour to coordinate your private premium tour.
            </p>

            <button
              onClick={() => setShowSuccessModal(false)}
              style={{
                width: '100%',
                padding: '1rem',
                borderRadius: '16px',
                background: '#0f172a',
                color: 'white',
                border: 'none',
                fontWeight: 700,
                cursor: 'pointer',
                fontSize: '1rem',
                boxShadow: '0 4px 12px rgba(15, 23, 42, 0.15)',
                transition: 'background 0.2s'
              }}
              onMouseOver={e => e.currentTarget.style.background = '#1e293b'}
              onMouseOut={e => e.currentTarget.style.background = '#0f172a'}
            >
              Back to Estates
            </button>
          </motion.div>
        </div>
      )}

      {/* Inquiry Modal */}
      {showInquiryModal && selectedProperty && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(16px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          padding: '2rem'
        }} onClick={() => setShowInquiryModal(false)}>
          <motion.div
            initial={{ scale: 0.9, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            style={{
              background: 'white',
              width: '100%',
              maxWidth: '500px',
              borderRadius: '28px',
              padding: '2.5rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              position: 'relative'
            }}
            onClick={e => e.stopPropagation()}
          >
            <button
                onClick={() => setShowInquiryModal(false)}
                style={{
                  position: 'absolute',
                  top: '1.5rem',
                  right: '1.5rem',
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  background: '#f1f5f9',
                  border: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  fontWeight: 900,
                  fontSize: '1rem'
                }}
              >
                ✕
              </button>
              
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.5rem', fontWeight: 900, color: '#0f172a' }}>Inquire Now</h3>
            <p style={{ color: '#64748b', marginBottom: '2rem', fontSize: '0.95rem' }}>Send a direct inquiry for <strong style={{ color: '#0f172a' }}>{selectedProperty.title}</strong>.</p>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <input type="text" placeholder="Full Name" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <input type="email" placeholder="Email Address" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <input type="text" placeholder="Phone Number" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <textarea defaultValue={`I would like to schedule a viewing and inquire about ${selectedProperty.title}.`} rows="4" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem', resize: 'none' }}></textarea>
              
              <button
                onClick={() => {
                  setShowInquiryModal(false);
                  setShowSuccessModal(true);
                  setSelectedProperty(null);
                }}
                style={{
                  width: '100%',
                  padding: '1.1rem',
                  borderRadius: '12px',
                  background: '#0f172a',
                  color: 'white',
                  border: 'none',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontSize: '1rem',
                  boxShadow: '0 4px 12px rgba(15, 23, 42, 0.15)',
                  marginTop: '0.5rem'
                }}
              >
                Send Inquiry
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Global Contact Section */}
      <div style={{ background: '#0f172a', padding: '4rem 2rem', color: 'white', marginTop: '4rem' }} className="contact-grid-wrapper">
        <div style={{ maxWidth: '1400px', margin: '0 auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4rem' }} className="contact-grid">
          <div>
            <span style={{ color: '#38bdf8', fontSize: '0.85rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '2px' }}>Get In Touch</span>
            <h2 style={{ fontSize: '2.5rem', fontWeight: 900, margin: '1rem 0 1.5rem', lineHeight: '1.2' }}>Let's find your<br/>dream estate.</h2>
            <p style={{ color: '#94a3b8', fontSize: '1.1rem', marginBottom: '3rem', lineHeight: '1.6' }}>Our luxury real estate experts are available 24/7 to assist you with private tours, investment inquiries, and exclusive off-market listings.</p>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Phone size={20} color="#38bdf8" />
                </div>
                <div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600 }}>Call Us Directly</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 800 }}>0996985228</div>
                </div>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Mail size={20} color="#38bdf8" />
                </div>
                <div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600 }}>Email Address</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 800 }}>ermiasgesgis@gmail.com</div>
                </div>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <MapPin size={20} color="#38bdf8" />
                </div>
                <div>
                  <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontWeight: 600 }}>Corporate Office</div>
                  <div style={{ fontSize: '1.1rem', fontWeight: 800 }}>Bole Medhanialem, Addis Ababa</div>
                </div>
              </div>
            </div>
          </div>
          
          <div style={{ background: 'white', borderRadius: '24px', padding: '3rem' }}>
            <h3 style={{ color: '#0f172a', fontSize: '1.5rem', fontWeight: 800, margin: '0 0 2rem' }}>Send a Message</h3>
            <form onSubmit={(e) => { e.preventDefault(); setShowSuccessModal(true); }} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <input required type="text" placeholder="Full Name" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <input required type="email" placeholder="Email Address" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <input required type="text" placeholder="Phone Number" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <textarea required placeholder="How can we help you?" rows="4" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem', resize: 'none' }}></textarea>
              <button type="submit" style={{ padding: '1.1rem', background: '#0f172a', color: 'white', border: 'none', borderRadius: '12px', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', marginTop: '0.5rem' }}>Submit Inquiry</button>
            </form>
          </div>
        </div>
      </div>
      </main>

      {/* Floating Action Bar */}
      <div style={{
        position: 'fixed',
        bottom: '2rem',
        left: '50%',
        transform: 'translateX(-50%)',
        background: 'rgba(15, 23, 42, 0.95)',
        backdropFilter: 'blur(10px)',
        padding: '0.5rem 1rem',
        borderRadius: '50px',
        display: 'flex',
        gap: '0.5rem',
        zIndex: 50,
        boxShadow: '0 20px 40px rgba(0,0,0,0.2)'
      }} className="floating-action-bar">
        <a href="tel:+251996985228" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#38bdf8', color: '#0f172a', padding: '0.75rem 1.25rem', borderRadius: '50px', fontWeight: 800, fontSize: '0.85rem', textDecoration: 'none', transition: 'all 0.2s' }}>
          <Phone size={16} /> Call Now
        </a>
        <a href="https://wa.me/qr/E4DFLRL5BK54I1" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#25D366', color: 'white', padding: '0.75rem 1.25rem', borderRadius: '50px', fontWeight: 800, fontSize: '0.85rem', textDecoration: 'none', transition: 'all 0.2s' }}>
          <MessageCircle size={16} /> WhatsApp
        </a>
        <button onClick={() => setShowBrochureModal(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'transparent', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: '0.75rem 1.25rem', borderRadius: '50px', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', transition: 'all 0.2s' }}>
          <FileText size={16} /> Request Brochure
        </button>
      </div>

      {/* Brochure Request Modal */}
      {showBrochureModal && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(16px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: '2rem'
        }} onClick={() => setShowBrochureModal(false)}>
          <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} style={{ background: 'white', width: '100%', maxWidth: '440px', borderRadius: '28px', padding: '2.5rem', position: 'relative', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)' }} onClick={e => e.stopPropagation()}>
            <button onClick={() => setShowBrochureModal(false)} style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', width: '36px', height: '36px', borderRadius: '50%', background: '#f1f5f9', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontWeight: 900 }}>✕</button>
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.5rem', fontWeight: 900, color: '#0f172a' }}>Request Brochure</h3>
            <p style={{ color: '#64748b', marginBottom: '2rem', fontSize: '0.95rem' }}>Receive our exclusive portfolio prospectus instantly.</p>
            <form onSubmit={(e) => { e.preventDefault(); setShowBrochureModal(false); setShowSuccessModal(true); }} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <input required type="text" placeholder="Full Name" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <input required type="email" placeholder="Email Address" style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem' }} />
              <select required style={{ padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#f8fafc', fontSize: '0.95rem', color: '#475569' }}>
                <option value="">Select Property Interest</option>
                <option value="villas">Luxury Villas</option>
                <option value="commercial">Commercial Towers</option>
                <option value="penthouses">Sky Penthouses</option>
                <option value="all">Full Portfolio</option>
              </select>
              <button type="submit" style={{ width: '100%', padding: '1.1rem', borderRadius: '12px', background: '#0f172a', color: 'white', border: 'none', fontWeight: 800, cursor: 'pointer', fontSize: '1rem', marginTop: '0.5rem' }}>Send Prospectus</button>
            </form>
          </motion.div>
        </div>
      )}

      {/* Hidden Login Modal — triggered by triple-tap on search bar */}
      {showHiddenLogin && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', backdropFilter: 'blur(16px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99999, padding: '2rem' }}
          onClick={() => setShowHiddenLogin(false)}
        >
          <div
            style={{ background: 'white', width: '100%', maxWidth: '400px', borderRadius: '28px', padding: '2.5rem', position: 'relative', boxShadow: '0 25px 50px rgba(0,0,0,0.3)' }}
            onClick={e => e.stopPropagation()}
          >
            <button
              onClick={() => setShowHiddenLogin(false)}
              style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', width: '36px', height: '36px', borderRadius: '50%', background: '#f1f5f9', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontWeight: 900, fontSize: '1rem' }}
            >✕</button>

            <div style={{ marginBottom: '2rem' }}>
              <div style={{ width: '48px', height: '48px', background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fbbf24', fontWeight: 900, fontSize: '1.25rem', marginBottom: '1rem', border: '1px solid rgba(251, 191, 36, 0.3)' }}>E</div>
              <h3 style={{ margin: '0 0 0.25rem', fontSize: '1.5rem', fontWeight: 900, color: '#0f172a' }}>ETHIO LUXURY Portal</h3>
              <p style={{ margin: 0, color: '#64748b', fontSize: '0.9rem' }}>Sign in to access your private dashboard</p>
            </div>

            {hiddenError && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', padding: '0.75rem 1rem', borderRadius: '10px', fontSize: '0.875rem', marginBottom: '1.25rem', fontWeight: 600 }}>
                {hiddenError}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.5rem' }}>
              <input
                type="email"
                placeholder="Email address"
                value={hiddenEmail}
                onChange={e => setHiddenEmail(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleHiddenLogin()}
                autoFocus
                style={{ padding: '1rem 1.25rem', borderRadius: '12px', border: '1.5px solid #e2e8f0', outline: 'none', fontSize: '0.95rem', background: '#f8fafc', transition: 'border-color 0.2s' }}
                onFocus={e => e.target.style.borderColor = '#0f172a'}
                onBlur={e => e.target.style.borderColor = '#e2e8f0'}
              />
              <div style={{ position: 'relative' }}>
                <input
                  type={showHiddenPassword ? 'text' : 'password'}
                  placeholder="Password"
                  value={hiddenPassword}
                  onChange={e => setHiddenPassword(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleHiddenLogin()}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '1rem 3rem 1rem 1.25rem', borderRadius: '12px', border: '1.5px solid #e2e8f0', outline: 'none', fontSize: '0.95rem', background: '#f8fafc', transition: 'border-color 0.2s' }}
                  onFocus={e => e.target.style.borderColor = '#0f172a'}
                  onBlur={e => e.target.style.borderColor = '#e2e8f0'}
                />
                <button
                  type="button"
                  onClick={() => setShowHiddenPassword(prev => !prev)}
                  aria-label={showHiddenPassword ? 'Hide password' : 'Show password'}
                  title={showHiddenPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: '0.85rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: '#64748b',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '0.25rem'
                  }}
                >
                  {showHiddenPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button
              onClick={handleHiddenLogin}
              disabled={hiddenLoading}
              style={{ width: '100%', padding: '1rem', borderRadius: '12px', background: hiddenLoading ? '#94a3b8' : '#0f172a', color: 'white', border: 'none', fontWeight: 800, fontSize: '1rem', cursor: hiddenLoading ? 'not-allowed' : 'pointer', transition: 'background 0.2s' }}
            >
              {hiddenLoading ? 'Signing in…' : 'Sign In'}
            </button>
          </div>
        </div>
      )}

      {/* Styles for the page */}
      <style>{`
        *:focus-visible { outline: 3px solid #38bdf8; outline-offset: 2px; }
        button:focus-visible, input:focus-visible, select:focus-visible, a:focus-visible { outline: 3px solid #38bdf8; outline-offset: 2px; }
        
        @media (max-width: 1100px) {
          aside { width: 80px !important; padding: 2rem 1rem !important; }
          aside span, aside nav span { display: none; }
          main { padding: 2rem !important; }
          h1 { font-size: 3rem !important; }
        }
        .ermias-trust-banner { padding: 3rem 4rem; gap: 3rem; }
        .ermias-trust-stats { gap: 3rem; }
        @media (max-width: 768px) {
          aside { display: none !important; }
          main { padding: 1rem !important; width: 100% !important; max-width: 100% !important; margin: 0 !important; box-sizing: border-box !important; }
          .property-grid { grid-template-columns: 1fr !important; gap: 1.5rem !important; }
          div[style*="gridTemplateColumns: repeat(auto-fit"] { grid-template-columns: 1fr !important; }
          h1 { font-size: 2.5rem !important; }
          .hero-section { height: 350px !important; }
          .contact-grid { grid-template-columns: 1fr !important; gap: 2rem !important; }
          .contact-grid-wrapper { padding: 3rem 1rem !important; border-radius: 0 !important; }
          .floating-action-bar { width: 90%; justify-content: space-between; padding: 0.5rem; }
          .floating-action-bar a, .floating-action-bar button { padding: 0.75rem 0.5rem !important; flex: 1; justify-content: center; font-size: 0.75rem !important; }
          .ermias-trust-banner { padding: 2rem 1.5rem !important; gap: 1.5rem !important; }
          .ermias-trust-stats { gap: 1rem !important; flex-wrap: wrap !important; width: 100%; justify-content: space-between; }
          .ermias-trust-stats > div { min-width: 45%; }
          .property-grid-header { flex-direction: column !important; align-items: flex-start !important; }
        }
      `}</style>
    </div>
  );
};

export default PublicDashboard;
