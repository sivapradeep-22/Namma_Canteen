# 🍽️ NAMMA CANTEEN — நம்ம கேண்டீன்

### Smart Campus Food Ordering & Queue Intelligence Platform

**A smarter way to order food, manage canteen queues, and improve campus dining experiences.**

<p align="center">
  <a href="https://aistudio.google.com/apps/77eaeba1-8a1f-4db1-a871-7d9c4484e8cc?showAssistant=true&showPreview=true&fullscreenApplet=true">
    🚀 View Live Project
  </a>
</p>

---

## 📌 About the Project

**Namma Canteen** is a smart digital canteen management platform designed for university campuses, with a focus on improving the traditional food ordering and queue management experience.

Students often spend valuable time waiting in long queues, checking food availability, and making payments at crowded canteen counters.

Namma Canteen aims to simplify this process through a unified digital platform that connects students, canteen staff, and administrators.

The platform brings together digital food ordering, campus ID verification, wallet-based payment simulation, real-time order tracking, queue management, and inventory monitoring.

Designed with the needs of an Indian university campus in mind, it also supports a bilingual English and Tamil experience.

## 🎯 Problem Statement

Traditional university canteens commonly face challenges such as:

- Long queues during peak hours.
- Manual order and token management.
- Difficulty checking food availability.
- Delays in order preparation and collection.
- Limited visibility into kitchen operations.
- Inefficient inventory and food wastage management.
- Lack of centralized order tracking.

## 💡 Our Solution

Namma Canteen provides a connected digital ecosystem that enables students to browse food items, place orders, receive tokens, and monitor order progress.

Canteen staff can manage incoming orders and preparation statuses, while administrators can monitor menu availability, inventory, transactions, and operational activity.

## ✨ Key Features

### 👨‍🎓 1. Student Application

- Student-friendly dashboard.
- Digital food menu.
- English and Tamil language support.
- Food categories and item availability.
- Shopping cart and order placement.
- Order confirmation and token generation.
- Live order status tracking.
- Order history.

### 🪪 2. Smart Campus ID Verification

- Simulated NFC card identification.
- PIN-based student verification.
- Campus check-in workflow.
- Lost or stolen card freeze functionality.
- Card status monitoring.

*The NFC workflow is a prototype simulation unless compatible physical hardware is integrated.*

### 💳 3. Digital Wallet & Payment

- Demonstration semester wallet.
- Wallet balance and transaction history.
- Simulated UPI/GPay payment option.
- Cash-at-counter payment option.
- Wallet debit and refund records.
- No-show settlement demonstration.

*All demonstration payment flows must be clearly distinguished from real financial transactions.*

### 🍳 4. Canteen Staff Dashboard

- Incoming order management.
- Order acceptance.
- Food preparation status.
- Ready-for-pickup updates.
- Order collection verification.
- Counter-based order management.

### 📺 5. Live Token Display

- Real-time token updates.
- Now Preparing section.
- Ready for Pickup section.
- Large, easy-to-read token numbers.
- Separate counter visibility.

### 📦 6. Smart Inventory Management

- Menu availability management.
- Food stock monitoring.
- Automatic stock deduction during valid orders.
- Eligible item restocking.
- Wastage record management.
- Low-stock monitoring.

### 🧠 7. Intelligent Queue Management

- Fast Counter and Main Kitchen separation.
- Queue workload monitoring.
- Estimated preparation time.
- Dynamic pickup-time estimation.
- Live order status synchronization.

### 📊 8. Admin Dashboard

- Centralized canteen management.
- Menu and price management.
- Inventory monitoring.
- Order analytics.
- Payment summaries.
- Food wastage monitoring.
- Demonstration rush simulator.

## 🚀 Special Innovations

| Innovation | Purpose |
|---|---|
| NFC + PIN verification | Adds a campus identity verification layer |
| Instant card freeze | Helps block use of a reported lost card |
| Digital semester wallet | Demonstrates cashless campus payments |
| Smart Queue Intelligence | Estimates waiting time using active workload |
| Category-aware expiry | Separates eligible restocking from wastage |
| Live Token Board | Improves pickup visibility |
| Demo Rush Simulator | Demonstrates system behavior under concurrent orders |

## 🛠️ Technology Stack

The intended project architecture uses the following technologies. Verify the actual implementation against the repository before treating every item as an implemented dependency.

| Technology | Purpose |
|---|---|
| React | Frontend development |
| Vite | Development and build tooling |
| TypeScript | Type-safe application development |
| Tailwind CSS | Responsive interface styling |
| Supabase | Backend and database services |
| PostgreSQL | Relational data storage |
| Supabase Auth | User authentication |
| Supabase Realtime | Live application updates |
| Lucide React | Interface icons |
| Recharts | Dashboard analytics |

## 🏗️ System Architecture

The platform is designed around four connected interfaces:

1. **Student Application** — Food discovery, ordering, identity verification, wallet, and tracking.
2. **Staff Kitchen Display System** — Incoming orders, preparation, and collection.
3. **Public Token Board** — Live preparation and pickup announcements.
4. **Admin Dashboard** — Menu, inventory, transactions, and analytics.

A shared backend coordinates the data and business operations between these interfaces.

## 🔄 How It Works

1. Student opens Namma Canteen.
2. Student browses the bilingual digital menu.
3. Student selects food items and adds them to the cart.
4. Student completes the configured verification and payment flow.
5. The system creates an order and assigns a token.
6. Canteen staff receive the order.
7. Staff update its preparation status.
8. The student and public token board receive updates.
9. Student collects the order after verification.

## 🧪 Demonstration Scenarios

The prototype is designed to demonstrate:

- Student food ordering.
- Campus ID and PIN verification.
- Lost-card freezing.
- Wallet transaction simulation.
- Order token generation.
- Real-time kitchen updates.
- Public token synchronization.
- Inventory changes.
- No-show expiry and settlement rules.
- Multiple concurrent demonstration orders.

## ⚙️ Getting Started

### Prerequisites

- Node.js (LTS recommended).
- npm.
- Git.
- Visual Studio Code.

### 1. Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
```

### 2. Navigate to the project

```bash
cd YOUR_REPOSITORY
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

If the application uses Supabase, create a `.env.local` file in the project root and add the required public configuration:

```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

Use the variable names required by the actual application source code. Never commit private service-role keys or other secrets.

### 5. Start the development server

```bash
npm run dev
```

### 6. Open the application

Visit the local URL displayed in your terminal, commonly:

```text
http://localhost:5173
```

## 🔐 Security Considerations

The prototype is designed around important security principles:

- NFC identifiers should not be treated as authentication credentials.
- PINs must be securely hashed.
- User access must be role-controlled.
- Wallet operations must be validated by trusted backend logic.
- Financial transactions should be recorded in an immutable ledger.
- Stock deductions and order creation should be atomic.
- Order tokens should be generated by the backend.
- Private student information must not appear on public displays.

Physical NFC integration, real payment processing, and production deployment require additional security validation and testing.

## 🌱 Future Enhancements

- Physical NFC reader integration.
- Secure university identity integration.
- Real payment gateway integration.
- AI-assisted food demand forecasting.
- Advanced queue prediction.
- Smart inventory forecasting.
- Student feedback and food ratings.
- Push notifications.
- Multi-canteen campus support.
- Detailed operational analytics.

## 🎓 Project Context

**Institution:** Anna University, Chennai  
**Project:** Namma Canteen  
**Domain:** Smart Campus / EdTech / Food Technology  
**Project Type:** Hackathon Prototype

## 👥 Team

**Developed by:** Namma Canteen Project Team

Add your team members and their respective contributions here.

## 📸 Screenshots

Add screenshots of your actual application in this section.

Suggested screenshots:

- Student home page.
- Digital food menu.
- Cart and checkout.
- Student wallet.
- NFC/PIN verification.
- Staff kitchen dashboard.
- Live public token board.
- Admin analytics dashboard.

Example:

```markdown
![Student Dashboard](screenshots/student-dashboard.png)
![Menu](screenshots/menu.png)
![Staff Dashboard](screenshots/staff-dashboard.png)
![Token Board](screenshots/token-board.png)
![Admin Dashboard](screenshots/admin-dashboard.png)
```

## 📄 License

This project is developed as an educational hackathon prototype. Add an appropriate open-source license if you intend to distribute the source code publicly.

---

<p align="center">
  **NAMMA CANTEEN — நம்ம கேண்டீன்**
  
  *Smart Ordering. Less Waiting. Better Campus Dining.*
</p>
