export type UserRole = 'ATTENDEE' | 'ORGANIZER' | 'STAFF' | 'ADMIN';
export type EventStatus = 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'CANCELLED';
export type LeadSource = 'SIGNUP' | 'BOOKING' | 'INQUIRY';
export type PaymentGateway = 'razorpay' | 'cashfree';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  phone?: string;
  organization?: string;
  role: UserRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TicketTier {
  id: string;
  name: string;
  price: number;
  capacity: number;
  soldCount: number;
}

export interface EventItem {
  id: string;
  organizerId: string;
  organizerName: string;
  title: string;
  description: string;
  bannerImage: string;
  category: string;
  venue: string;
  date: string;
  time: string;
  status: EventStatus;
  ticketTiers: TicketTier[];
  checkedInCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BookingItem {
  tierId: string;
  tierName: string;
  quantity: number;
  unitPrice: number;
}

export interface BookingRecord {
  id: string;
  userId: string;
  organizerId: string;
  eventId: string;
  eventTitle: string;
  attendeeName: string;
  attendeeEmail: string;
  items: BookingItem[];
  totalAmount: number;
  currency: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  status: BookingStatus;
  gateway?: PaymentGateway;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TicketRecord {
  id: string;
  bookingId: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  eventVenue: string;
  organizerId: string;
  userId: string;
  attendeeName: string;
  tierId: string;
  tierName: string;
  qrCodeToken: string;
  isUsed: boolean;
  checkedInAt?: string;
  checkedInBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeadRecord {
  id: string;
  userId: string;
  organizerId?: string;
  name: string;
  email: string;
  phone?: string;
  organization?: string;
  source: LeadSource;
  eventId?: string;
  eventTitle?: string;
  interestCategory?: string;
  totalValue: number;
  createdAt?: unknown;
}

export interface VerificationResult {
  status: 'SUCCESS' | 'DUPLICATE' | 'INVALID';
  message: string;
  attendeeName?: string;
  tierName?: string;
  eventTitle?: string;
  checkedInAt?: string;
}

// Synchronized verbatim with firebase-blueprint.json limits
export const FIELD_LIMITS = {
  NAME_MAX: 100,
  TITLE_MAX: 140,
  DESCRIPTION_MAX: 4000,
  VENUE_MAX: 200,
  CATEGORY_MAX: 48,
  PHONE_MAX: 24,
  ORG_MAX: 120,
  TIERS_MAX: 8,
} as const;

export const EVENT_CATEGORIES = [
  'All',
  'Technology',
  'Music & Sound',
  'Design & Art',
  'Business',
  'Culture',
] as const;

export const PRESET_BANNERS = [
  {
    label: 'Obsidian Auditorium',
    url: '/src/assets/images/hero_evently_stage_1794822086139.jpg',
  },
  {
    label: 'Keynote Amphitheater',
    url: '/src/assets/images/event_tech_summit_1794822086705.jpg',
  },
  {
    label: 'Acoustic Sanctuary',
    url: '/src/assets/images/event_electronic_music_1794822086627.jpg',
  },
  {
    label: 'Contemporary Gallery',
    url: '/src/assets/images/event_design_gala_1794822087197.jpg',
  },
] as const;

export const HERO_BANNER_URL = '/src/assets/images/hero_evently_stage_1794822086139.jpg';
