import { useState } from 'react';
import type { FormEvent } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { ArrowLeft, Mail, MapPin, Phone } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { FIELD_LIMITS } from '../types/evently';

export type LegalPageId = 'privacy' | 'terms' | 'refunds' | 'contact';

interface LegalPagesProps {
  page: LegalPageId;
  onSelectPage: (page: LegalPageId) => void;
  onBack: () => void;
}

const BUSINESS_NAME = import.meta.env.VITE_LEGAL_BUSINESS_NAME || 'Evently';
const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'yogendrababu899@gmail.com';
const SUPPORT_PHONE = import.meta.env.VITE_SUPPORT_PHONE || 'Available via email support';
const BUSINESS_ADDRESS = import.meta.env.VITE_BUSINESS_ADDRESS || 'India';

const PAGE_TABS: Array<{ id: LegalPageId; label: string }> = [
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms & Conditions' },
  { id: 'refunds', label: 'Refund & Cancellation' },
  { id: 'contact', label: 'Contact Us' },
];

export function LegalPages({ page, onSelectPage, onBack }: LegalPagesProps) {
  const { firebaseUser, profile } = useAuth();
  const [name, setName] = useState(profile?.name || '');
  const [email, setEmail] = useState(profile?.email || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleContactSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (firebaseUser) {
        await addDoc(collection(db, 'leads'), {
          userId: firebaseUser.uid,
          name: (name.trim() || profile?.name || 'Guest').slice(0, FIELD_LIMITS.NAME_MAX),
          email: (email.trim() || profile?.email || SUPPORT_EMAIL).slice(0, 160),
          ...(phone.trim() ? { phone: phone.trim().slice(0, FIELD_LIMITS.PHONE_MAX) } : {}),
          source: 'INQUIRY',
          eventTitle: `Support Inquiry: ${message.trim().slice(0, 90)}`,
          interestCategory: 'Support',
          totalValue: 0,
          createdAt: serverTimestamp(),
        });
        setSubmitted(true);
        setMessage('');
      } else {
        const subject = encodeURIComponent(`[${BUSINESS_NAME}] Support Inquiry from ${name || 'Visitor'}`);
        const body = encodeURIComponent(`Name: ${name}\nEmail: ${email}\nPhone: ${phone}\n\n${message}`);
        window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
        setSubmitted(true);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'leads');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl px-6 py-14 space-y-10">
      <div className="space-y-6 border-b border-white/15 pb-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-white/70 hover:text-white uppercase cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Events
        </button>

        <div className="flex flex-wrap gap-2">
          {PAGE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectPage(tab.id)}
              className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider border whitespace-nowrap shrink-0 cursor-pointer ${
                page === tab.id
                  ? 'border-white bg-white text-black'
                  : 'border-white/20 bg-black text-white/70 hover:border-white/50 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {page === 'privacy' && (
        <article className="space-y-6 text-sm leading-relaxed text-white/80 max-w-[68ch]">
          <header className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
              Legal &amp; Compliance
            </p>
            <h1 className="font-display text-4xl font-bold text-white">Privacy Policy</h1>
            <p className="text-xs text-white/50">Effective Date: November 16, 2026 · Entity: {BUSINESS_NAME}</p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">1. Information We Collect</h2>
            <p>
              {BUSINESS_NAME} collects account registration details (name, email address, optional phone number, and
              organization), event booking records, and digital QR pass check-in timestamps strictly to deliver event
              ticketing, entry verification, and attendee support.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">2. Payment Security &amp; Razorpay</h2>
            <p>
              All online transactions are processed securely via Razorpay. {BUSINESS_NAME} does not store sensitive
              credit/debit card numbers, CVV codes, UPI PINs, or net-banking credentials on its servers. Only verified
              Razorpay order references, payment identifiers, and cryptographic confirmation signatures are retained for
              order reconciliation.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">3. Data Storage &amp; Access Control</h2>
            <p>
              User profiles, event records, and issued passes are stored in Google Cloud Firestore protected by strict
              role-based access rules. We never sell personal data to third-party brokers.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">4. Your Rights &amp; Contact</h2>
            <p>
              You may request access, correction, or deletion of your personal account records at any time by writing to{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="text-white underline underline-offset-4">
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          </section>
        </article>
      )}

      {page === 'terms' && (
        <article className="space-y-6 text-sm leading-relaxed text-white/80 max-w-[68ch]">
          <header className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
              Legal &amp; Compliance
            </p>
            <h1 className="font-display text-4xl font-bold text-white">Terms &amp; Conditions</h1>
            <p className="text-xs text-white/50">Effective Date: November 16, 2026 · Entity: {BUSINESS_NAME}</p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">1. Platform Scope</h2>
            <p>
              {BUSINESS_NAME} provides an online event discovery, multi-tier pass booking, and contactless QR check-in
              platform connecting attendees and event organizers. By creating an account or purchasing a pass, you agree
              to these terms.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">2. Pricing &amp; Digital Pass Validity</h2>
            <p>
              All ticket prices are listed in Indian Rupees (INR). Each issued pass contains a unique, cryptographically
              signed QR token valid for a single entry scan. Duplicating, tampering with, or reselling QR passes without
              organizer authorization is prohibited and invalidates entry.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">3. Organizer &amp; Attendee Conduct</h2>
            <p>
              Organizers are solely responsible for event delivery, venue safety, and schedule accuracy. Attendees must
              present valid digital passes at the venue gate and comply with venue entry policies.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">4. Governing Law</h2>
            <p>
              These terms are governed by the laws of India. Any disputes relating to transactions processed through{' '}
              {BUSINESS_NAME} shall be subject to applicable Indian jurisdiction.
            </p>
          </section>
        </article>
      )}

      {page === 'refunds' && (
        <article className="space-y-6 text-sm leading-relaxed text-white/80 max-w-[68ch]">
          <header className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
              Legal &amp; Compliance
            </p>
            <h1 className="font-display text-4xl font-bold text-white">
              Refund, Cancellation &amp; Digital Delivery Policy
            </h1>
            <p className="text-xs text-white/50">Effective Date: November 16, 2026 · Entity: {BUSINESS_NAME}</p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">1. No-Refund Policy on Confirmed Passes</h2>
            <p>
              All event passes purchased on {BUSINESS_NAME} are <strong>final and non-refundable</strong> once payment
              is confirmed, unless the event is cancelled or rescheduled by the organizer.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">2. Event Cancellation or Rescheduling</h2>
            <p>
              If an event is officially cancelled or rescheduled and you cannot attend the rescheduled date, you are
              eligible for a 100% refund of the ticket amount paid. Approved refunds are initiated via Razorpay and
              credited back to your original payment method within <strong>5–7 business days</strong>.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">3. Digital Pass Delivery (Zero Physical Shipping)</h2>
            <p>
              {BUSINESS_NAME} issues digital QR passes exclusively—no physical tickets are shipped. Passes are generated
              and delivered instantaneously to your <strong>My Passes</strong> wallet immediately upon successful payment
              verification.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-xl font-bold text-white">4. Duplicate Charges or Payment Failures</h2>
            <p>
              If an amount was debited during a failed transaction or duplicate charge, contact{' '}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="text-white underline underline-offset-4">
                {SUPPORT_EMAIL}
              </a>{' '}
              with your Razorpay Payment ID for expedited reconciliation.
            </p>
          </section>
        </article>
      )}

      {page === 'contact' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 space-y-6">
            <header className="space-y-2">
              <p className="text-xs font-semibold tracking-[0.2em] text-white/55 uppercase">
                Support &amp; Grievance Desk
              </p>
              <h1 className="font-display text-4xl font-bold text-white">Contact Us</h1>
              <p className="text-sm text-white/70">
                Reach {BUSINESS_NAME} for ticket reconciliation, organizer onboarding, or compliance inquiries.
              </p>
            </header>

            <div className="border border-[#374151] bg-[#111111] p-6 space-y-4 text-xs">
              <div>
                <p className="text-white/50 uppercase tracking-wider mb-1">Registered Entity</p>
                <p className="text-sm font-semibold text-white">{BUSINESS_NAME}</p>
              </div>
              <div className="flex items-start gap-2.5 text-white/80">
                <Mail className="h-4 w-4 shrink-0 text-white/50 mt-0.5" />
                <div>
                  <p className="text-white/50 uppercase tracking-wider text-[10px]">Support Email</p>
                  <a href={`mailto:${SUPPORT_EMAIL}`} className="text-white hover:underline">
                    {SUPPORT_EMAIL}
                  </a>
                </div>
              </div>
              <div className="flex items-start gap-2.5 text-white/80">
                <Phone className="h-4 w-4 shrink-0 text-white/50 mt-0.5" />
                <div>
                  <p className="text-white/50 uppercase tracking-wider text-[10px]">Support Phone</p>
                  <p className="font-mono text-white">{SUPPORT_PHONE}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 text-white/80">
                <MapPin className="h-4 w-4 shrink-0 text-white/50 mt-0.5" />
                <div>
                  <p className="text-white/50 uppercase tracking-wider text-[10px]">Operating Address</p>
                  <p className="text-white">{BUSINESS_ADDRESS}</p>
                </div>
              </div>
              <div className="border-t border-white/15 pt-3 text-white/55">
                Support Hours: Mon – Sat, 10:00 AM – 7:00 PM IST
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 border border-[#374151] bg-[#111111] p-6 sm:p-8">
            <h2 className="font-display text-2xl font-bold text-white">Send a Support Message</h2>
            {submitted ? (
              <div className="mt-6 border border-white/30 bg-black p-6 text-sm text-white space-y-3">
                <p className="font-semibold">Inquiry recorded.</p>
                <p className="text-xs text-white/70">
                  Our support desk will respond to your email address within 1 business day.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="text-xs font-semibold uppercase tracking-wider underline underline-offset-4 cursor-pointer"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <form onSubmit={handleContactSubmit} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-white/70 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={FIELD_LIMITS.NAME_MAX}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-white/70 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/70 mb-1.5">
                    Phone (Optional)
                  </label>
                  <input
                    type="tel"
                    maxLength={FIELD_LIMITS.PHONE_MAX}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 ..."
                    className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-white/70 mb-1.5">
                    Message / Payment Reference
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe your event, pass, or payment inquiry..."
                    className="w-full border border-white/25 bg-black px-4 py-3 text-sm text-white focus:border-white focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full border border-white bg-white py-3.5 text-xs font-semibold uppercase tracking-wider text-black hover:bg-white/90 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Submit Support Request'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
