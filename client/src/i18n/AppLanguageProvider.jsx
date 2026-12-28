import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import "./app-language.css";
// V90_IMPORTS — third language (Hinglish) + English fixes + picker
import { EXTRA_ENTRIES, EN_FIXES, toHinglish, translateExtraPattern, cleanWebLanguage, htmlLangFor } from "./hinglishWeb";
import WebLanguagePicker from "./WebLanguagePicker";
import "./v90-language-visibility.css";

const STORAGE_KEY = "himrideg_home_language";
const LANGUAGE_EVENT = "himrideg:language-change";
const AppLanguageContext = createContext(null);

const MANAGED_ROOTS = [".homePage", ".publicInfoPage", ".hbrPage"];
const ATTRIBUTES = ["placeholder", "title", "aria-label"];

// V90_STATE — active language for the DOM translator. Home / public /
// booking pages have their own English+Hindi copy; in Hinglish mode the
// translator converts their English text too.
let CURRENT_WEB_LANGUAGE = "en";

// The floating button covered Sign Up / profile on phones. Kept, not shown.
const SHOW_FLOATING_LANGUAGE_TOGGLE = false;

function isInManagedRoot(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return Boolean(element) && MANAGED_ROOTS.some((selector) => element.closest(selector));
}

const ENTRIES = [
  { en: "Home", hi: "मुखपृष्ठ", aliases: ["होम"] },
  { en: "Dashboard", hi: "डैशबोर्ड" },
  { en: "Customer Dashboard", hi: "ग्राहक डैशबोर्ड" },
  { en: "Driver Dashboard", hi: "चालक डैशबोर्ड" },
  { en: "Admin Dashboard", hi: "प्रशासक डैशबोर्ड" },
  // V84_COMPLETE_DASHBOARD_TRANSLATIONS
  { en: "HIMACHAL KI APNI RIDE", hi: "हिमाचल की अपनी यात्रा" },
  { en: "HimRideG Driver", hi: "HimRideG चालक" },
  { en: "HimRideG Customer", hi: "HimRideG ग्राहक" },
  { en: "HimRideG Admin", hi: "HimRideG प्रशासन" },
  { en: "Admin Panel", hi: "प्रशासन पैनल" },
  { en: "Admin Portal", hi: "प्रशासन पोर्टल" },
  { en: "Overview", hi: "सारांश" },
  { en: "Requests", hi: "अनुरोध" },
  { en: "Request", hi: "अनुरोध" },
  { en: "New Requests", hi: "नए अनुरोध" },
  { en: "Driver Rides", hi: "चालक यात्राएँ" },
  { en: "Scheduled", hi: "निर्धारित" },
  { en: "Active", hi: "सक्रिय" },
  { en: "Waiting Payment", hi: "भुगतान की प्रतीक्षा" },
  { en: "Completed", hi: "पूर्ण" },
  { en: "Cancelled", hi: "रद्द" },
  { en: "Accepted", hi: "स्वीकृत" },
  { en: "Started", hi: "शुरू" },
  { en: "My QR", hi: "मेरा क्यूआर" },
  { en: "My Profile", hi: "मेरी प्रोफ़ाइल" },
  { en: "Driver Profile", hi: "चालक प्रोफ़ाइल" },
  { en: "Customer Profile", hi: "ग्राहक प्रोफ़ाइल" },
  { en: "Personal Details", hi: "व्यक्तिगत विवरण" },
  { en: "Payment Settings", hi: "भुगतान सेटिंग" },
  { en: "Save Changes", hi: "बदलाव सहेजें" },
  { en: "Back to Dashboard", hi: "डैशबोर्ड पर वापस जाएँ" },
  { en: "Online • Available", hi: "ऑनलाइन • उपलब्ध" },
  { en: "Online • Busy", hi: "ऑनलाइन • व्यस्त" },
  { en: "Ride notifications", hi: "यात्रा सूचनाएँ" },
  { en: "Toggle online status", hi: "ऑनलाइन स्थिति बदलें" },
  { en: "Is section me koi ride nahi hai", hi: "इस भाग में कोई यात्रा नहीं है" },
  { en: "No ride requests", hi: "कोई यात्रा अनुरोध नहीं है" },
  { en: "No new requests", hi: "कोई नया अनुरोध नहीं है" },
  { en: "No active ride", hi: "कोई सक्रिय यात्रा नहीं है" },
  { en: "No completed rides", hi: "कोई पूर्ण यात्रा नहीं है" },
  { en: "No scheduled rides", hi: "कोई निर्धारित यात्रा नहीं है" },
  { en: "No payment pending rides", hi: "भुगतान लंबित कोई यात्रा नहीं है" },
  { en: "Current Ride", hi: "वर्तमान यात्रा" },
  { en: "Incoming Requests", hi: "आने वाले अनुरोध" },
  { en: "Request Details", hi: "अनुरोध विवरण" },
  { en: "Customer Name", hi: "ग्राहक का नाम" },
  { en: "Requested Vehicle", hi: "माँगा गया वाहन" },
  { en: "Requested Vehicle Type", hi: "माँगा गया वाहन प्रकार" },
  { en: "Vehicle", hi: "वाहन" },
  { en: "Location", hi: "स्थान" },
  { en: "My Location", hi: "मेरी जगह" },
  { en: "Open Map", hi: "नक्शा खोलें" },
  { en: "View Route", hi: "मार्ग देखें" },
  { en: "Start Navigation", hi: "नेविगेशन शुरू करें" },
  { en: "Customer Contact", hi: "ग्राहक संपर्क" },
  { en: "Driver Contact", hi: "चालक संपर्क" },
  { en: "Phone", hi: "फ़ोन" },
  { en: "Call", hi: "कॉल करें" },
  { en: "Message", hi: "संदेश" },
  { en: "Open", hi: "खोलें" },
  { en: "View", hi: "देखें" },
  { en: "Book New Ride", hi: "नई यात्रा बुक करें" },
  { en: "BOOK A RIDE", hi: "यात्रा बुक करें" },
  { en: "Travel With Us", hi: "हमारे साथ यात्रा करें" },
  { en: "Recent Activity", hi: "हाल की गतिविधि" },
  { en: "My Account", hi: "मेरा खाता" },
  { en: "Account Details", hi: "खाता विवरण" },
  { en: "Passenger", hi: "यात्री" },
  { en: "Passengers", hi: "यात्री" },
  { en: "Schedule", hi: "समय निर्धारित करें" },
  { en: "Schedule Ride", hi: "यात्रा निर्धारित करें" },
  { en: "Scheduled Ride", hi: "निर्धारित यात्रा" },
  { en: "Payment Option", hi: "भुगतान विकल्प" },
  { en: "Driver Details", hi: "चालक विवरण" },
  { en: "Ride Details", hi: "यात्रा विवरण" },
  { en: "Booking Details", hi: "बुकिंग विवरण" },
  { en: "Booking ID", hi: "बुकिंग आईडी" },
  { en: "Ride ID", hi: "यात्रा आईडी" },
  { en: "Created At", hi: "बनाने का समय" },
  { en: "Travel Date", hi: "यात्रा तारीख" },
  { en: "Pickup Time", hi: "पिकअप समय" },
  { en: "Drop Time", hi: "गंतव्य समय" },
  { en: "Search Driver", hi: "चालक खोजें" },
  { en: "Searching for driver", hi: "चालक खोजा जा रहा है" },
  { en: "Waiting for driver", hi: "चालक की प्रतीक्षा है" },
  { en: "Driver is arriving", hi: "चालक पिकअप की ओर आ रहा है" },
  { en: "Driver has arrived", hi: "चालक पहुँच गया है" },
  { en: "Driver Applications", hi: "चालक आवेदन" },
  { en: "Waiting Approval", hi: "स्वीकृति की प्रतीक्षा" },
  { en: "Driver Documents", hi: "चालक दस्तावेज़" },
  { en: "Document Verification", hi: "दस्तावेज़ सत्यापन" },
  { en: "Approve Application", hi: "आवेदन स्वीकृत करें" },
  { en: "Reject Application", hi: "आवेदन अस्वीकार करें" },
  { en: "Send Warning", hi: "चेतावनी भेजें" },
  { en: "Warnings", hi: "चेतावनियाँ" },
  { en: "Blocked Drivers", hi: "अवरुद्ध चालक" },
  { en: "Waiting Drivers", hi: "प्रतीक्षारत चालक" },
  { en: "All Drivers", hi: "सभी चालक" },
  { en: "All Customers", hi: "सभी ग्राहक" },
  { en: "Bookings", hi: "बुकिंग" },
  { en: "Withdrawals", hi: "निकासी" },
  { en: "Withdrawal Requests", hi: "निकासी अनुरोध" },
  { en: "Pending Withdrawals", hi: "लंबित निकासी" },
  { en: "Paid Withdrawals", hi: "भुगतान की गई निकासी" },
  { en: "Rejected Withdrawals", hi: "अस्वीकृत निकासी" },
  { en: "Mark Paid", hi: "भुगतान पूर्ण चिह्नित करें" },
  { en: "Admin Note", hi: "प्रशासनिक टिप्पणी" },
  { en: "Payout Reference", hi: "भुगतान संदर्भ" },
  { en: "Refresh Data", hi: "जानकारी रीफ़्रेश करें" },
  { en: "Driver Test Mode", hi: "चालक परीक्षण मोड" },
  { en: "Test Drivers", hi: "परीक्षण चालक" },
  { en: "All Bookings", hi: "सभी बुकिंग" },
  { en: "Pending Bookings", hi: "लंबित बुकिंग" },
  { en: "Accepted Bookings", hi: "स्वीकृत बुकिंग" },
  { en: "Started Bookings", hi: "शुरू हुई बुकिंग" },
  { en: "Completed Bookings", hi: "पूर्ण बुकिंग" },
  { en: "Cancelled Bookings", hi: "रद्द बुकिंग" },
  { en: "Search by name, phone or vehicle", hi: "नाम, फ़ोन या वाहन से खोजें" },
  { en: "No drivers found", hi: "कोई चालक नहीं मिला" },
  { en: "No customers found", hi: "कोई ग्राहक नहीं मिला" },
  { en: "No bookings found", hi: "कोई बुकिंग नहीं मिली" },
  { en: "No withdrawal requests", hi: "कोई निकासी अनुरोध नहीं है" },
  // V83_LAYOUT_SAFE_DASHBOARD_TRANSLATIONS
  { en: "Searching driver", hi: "चालक खोजा जा रहा है" },
  { en: "Searching Driver", hi: "चालक खोजा जा रहा है" },
  { en: "Driver assigned", hi: "चालक तय हो गया" },
  { en: "Driver Assigned", hi: "चालक तय हो गया" },
  { en: "Driver arriving", hi: "चालक पिकअप की ओर आ रहा है" },
  { en: "Driver arrived", hi: "चालक पहुँच गया" },
  { en: "Ride started", hi: "यात्रा शुरू हो गई" },
  { en: "Payment pending", hi: "भुगतान लंबित" },
  { en: "Driver ne fare offer kiya", hi: "चालक ने किराया प्रस्ताव भेजा" },
  { en: "Fare Lock ho gaya ✅", hi: "किराया तय हो गया ✅" },
  { en: "Fare Locked", hi: "किराया तय हो गया" },
  { en: "Fare Negotiation", hi: "किराया बातचीत" },
  { en: "Fare Offer Sent", hi: "किराया प्रस्ताव भेजा गया" },
  { en: "Accepted — Fare bhejo", hi: "स्वीकार किया — किराया भेजें" },
  { en: "Going to Pickup", hi: "पिकअप की ओर जा रहे हैं" },
  { en: "Waiting for Payment", hi: "भुगतान की प्रतीक्षा" },
  { en: "Expired", hi: "समय समाप्त" },
  { en: "Final Fare Sync Recovery", hi: "अंतिम किराया समन्वय सुधार" },
  { en: "Driver FINAL Fare", hi: "चालक का अंतिम किराया" },
  { en: "One-Time Counter Sent", hi: "एक बार का प्रतिप्रस्ताव भेजा गया" },
  { en: "Driver Fare", hi: "चालक का किराया" },
  { en: "Counter Offer", hi: "किराया प्रतिप्रस्ताव" },
  { en: "One-time counter fare (₹)", hi: "एक बार का प्रतिप्रस्ताव किराया (₹)" },
  { en: "Fare accept ho gaya. Driver ka GO TO PICKUP ab enabled hai.", hi: "किराया स्वीकार हो गया। चालक अब पिकअप के लिए रवाना हो सकता है।" },
  { en: "Driver final fare amount sync nahi hua. Driver ko FINAL fare resend karna hoga. ₹0 ko Accept/Reject ke liye kabhi show nahi kiya jayega.", hi: "चालक का अंतिम किराया समन्वित नहीं हुआ। चालक को अंतिम किराया दोबारा भेजना होगा। ₹0 को स्वीकार या अस्वीकार करने के लिए नहीं दिखाया जाएगा।" },
  { en: "Ye driver ka final offer hai. Ab sirf Accept ya Reject kar sakte hain. Accept par fare lock hoga aur driver ka GO TO PICKUP enable hoga.", hi: "यह चालक का अंतिम किराया प्रस्ताव है। अब केवल स्वीकार या अस्वीकार किया जा सकता है। स्वीकार करने पर किराया तय होगा और चालक पिकअप के लिए जा सकेगा।" },
  { en: "Waiting for driver FINAL fare... Counter Offer ab dobara available nahi hoga.", hi: "चालक के अंतिम किराए की प्रतीक्षा है। अब दोबारा प्रतिप्रस्ताव नहीं भेजा जा सकता।" },
  { en: "Fare pasand hai to Accept karein. Reject kar sakte hain, ya ek baar Counter Offer bhej sakte hain.", hi: "किराया सही लगे तो स्वीकार करें। आप अस्वीकार कर सकते हैं या एक बार किराया प्रतिप्रस्ताव भेज सकते हैं।" },
  { en: "Not selected", hi: "चयन नहीं किया गया" },
  { en: "Pickup location", hi: "पिकअप स्थान" },
  { en: "Drop location", hi: "गंतव्य स्थान" },
  { en: "Destination", hi: "गंतव्य" },
  { en: "Current Location", hi: "वर्तमान स्थान" },
  { en: "Use My Location", hi: "मेरी वर्तमान जगह उपयोग करें" },
  { en: "Navigate", hi: "रास्ता खोलें" },
  { en: "Call Customer", hi: "ग्राहक को कॉल करें" },
  { en: "Call Driver", hi: "चालक को कॉल करें" },
  { en: "View Details", hi: "विवरण देखें" },
  { en: "Details", hi: "विवरण" },
  { en: "Status", hi: "स्थिति" },
  { en: "Date", hi: "तारीख" },
  { en: "Fare", hi: "किराया" },
  { en: "Distance", hi: "दूरी" },
  { en: "From", hi: "कहाँ से" },
  { en: "To", hi: "कहाँ तक" },
  { en: "Today", hi: "आज" },
  { en: "This Week", hi: "इस सप्ताह" },
  { en: "This Month", hi: "इस महीने" },
  { en: "Notifications", hi: "सूचनाएँ" },
  { en: "No rides found", hi: "कोई यात्रा नहीं मिली" },
  { en: "No data found", hi: "कोई जानकारी नहीं मिली" },
  { en: "Retry", hi: "दोबारा प्रयास करें" },
  { en: "Total Drivers", hi: "कुल चालक" },
  { en: "Total Customers", hi: "कुल ग्राहक" },
  { en: "Total Rides", hi: "कुल यात्राएँ" },
  { en: "Pending Approvals", hi: "लंबित स्वीकृतियाँ" },
  { en: "Driver Management", hi: "चालक प्रबंधन" },
  { en: "Customer Management", hi: "ग्राहक प्रबंधन" },
  { en: "Booking Management", hi: "बुकिंग प्रबंधन" },
  { en: "All Bookings", hi: "सभी बुकिंग" },
  { en: "Pending Bookings", hi: "लंबित बुकिंग" },
  { en: "Blocked Drivers", hi: "अवरुद्ध चालक" },
  { en: "Warnings", hi: "चेतावनियाँ" },
  { en: "Warning", hi: "चेतावनी" },
  { en: "Block Driver", hi: "चालक को अवरुद्ध करें" },
  { en: "Unblock Driver", hi: "चालक से अवरोध हटाएँ" },
  { en: "Withdrawals", hi: "निकासी अनुरोध" },
  { en: "Withdrawal Requests", hi: "निकासी अनुरोध" },
  { en: "Mark Paid", hi: "भुगतान पूर्ण चिह्नित करें" },
  { en: "Verify", hi: "सत्यापित करें" },
  { en: "Verified", hi: "सत्यापित" },
  { en: "Rejected", hi: "अस्वीकृत" },
  { en: "Waiting", hi: "प्रतीक्षा में" },
  { en: "Blocked", hi: "अवरुद्ध" },
  { en: "All", hi: "सभी" },
  { en: "Refresh Data", hi: "जानकारी रीफ़्रेश करें" },
  { en: "Data refreshed", hi: "जानकारी रीफ़्रेश हो गई" },
  { en: "Legal Name", hi: "कानूनी नाम" },
  { en: "Vehicle Details", hi: "वाहन विवरण" },
  { en: "Registration Number", hi: "पंजीकरण नंबर" },
  { en: "Document verified!", hi: "दस्तावेज़ सत्यापित हो गया!" },
  { en: "Document rejected!", hi: "दस्तावेज़ अस्वीकार हो गया!" },
  { en: "Driver successfully approved", hi: "चालक सफलतापूर्वक स्वीकृत हुआ" },
  { en: "Driver application rejected", hi: "चालक का आवेदन अस्वीकार हुआ" },
  { en: "Driver blocked", hi: "चालक अवरुद्ध किया गया" },
  { en: "Driver unblocked", hi: "चालक से अवरोध हटा दिया गया" },
  { en: "Customer", hi: "ग्राहक" },
  { en: "Driver", hi: "चालक" },
  { en: "Admin", hi: "प्रशासक" },
  { en: "Customers", hi: "ग्राहक" },
  { en: "Drivers", hi: "चालक" },
  { en: "Rides", hi: "यात्राएँ" },
  { en: "Ride", hi: "यात्रा" },
  { en: "Book Ride", hi: "यात्रा बुक करें" },
  { en: "Book a Ride", hi: "यात्रा बुक करें" },
  { en: "My Rides", hi: "मेरी यात्राएँ" },
  { en: "Active Ride", hi: "सक्रिय यात्रा" },
  { en: "ACTIVE RIDE", hi: "सक्रिय यात्रा" },
  { en: "Ride Requests", hi: "यात्रा अनुरोध" },
  { en: "New Ride Request", hi: "नया यात्रा अनुरोध" },
  { en: "Recent Rides", hi: "हाल की यात्राएँ" },
  { en: "Completed Rides", hi: "पूरी हुई यात्राएँ" },
  { en: "Cancelled Rides", hi: "रद्द यात्राएँ" },
  { en: "Ride History", hi: "यात्रा इतिहास" },
  { en: "Earning History", hi: "कमाई इतिहास" },
  { en: "History", hi: "इतिहास" },
  { en: "Account", hi: "खाता" },
  { en: "Profile", hi: "प्रोफ़ाइल" },
  { en: "Settings", hi: "सेटिंग" },
  { en: "Help", hi: "सहायता" },
  { en: "Support", hi: "सहायता" },
  { en: "Safety", hi: "सुरक्षा" },
  { en: "Logout", hi: "लॉग आउट" },
  { en: "Log Out", hi: "लॉग आउट" },
  { en: "Login", hi: "लॉगिन" },
  { en: "Sign Up", hi: "खाता बनाएँ" },
  { en: "Create Account", hi: "खाता बनाएँ" },
  { en: "Back", hi: "वापस" },
  { en: "Close", hi: "बंद करें" },
  { en: "Cancel", hi: "रद्द करें" },
  { en: "Confirm", hi: "पुष्टि करें" },
  { en: "Continue", hi: "आगे बढ़ें" },
  { en: "Save", hi: "सहेजें" },
  { en: "Update", hi: "अपडेट करें" },
  { en: "Edit", hi: "संपादित करें" },
  { en: "Delete", hi: "हटाएँ" },
  { en: "Submit", hi: "जमा करें" },
  { en: "Done", hi: "पूरा करें" },
  { en: "Search", hi: "खोजें" },
  { en: "Refresh", hi: "रीफ़्रेश करें" },
  { en: "Loading...", hi: "लोड हो रहा है..." },
  { en: "Please wait...", hi: "कृपया प्रतीक्षा करें..." },
  { en: "Online", hi: "ऑनलाइन" },
  { en: "Offline", hi: "ऑफ़लाइन" },
  { en: "Go Online", hi: "ऑनलाइन जाएँ" },
  { en: "Go Offline", hi: "ऑफ़लाइन जाएँ" },
  { en: "Available", hi: "उपलब्ध" },
  { en: "Unavailable", hi: "अनुपलब्ध" },
  { en: "Waiting for new request", hi: "नए अनुरोध की प्रतीक्षा है" },
  { en: "Waiting for response", hi: "जवाब की प्रतीक्षा है" },
  { en: "Accept", hi: "स्वीकार करें" },
  { en: "Reject", hi: "अस्वीकार करें" },
  { en: "Resend", hi: "दोबारा भेजें" },
  { en: "Cancel Ride", hi: "यात्रा रद्द करें" },
  { en: "Send Fare", hi: "किराया भेजें" },
  { en: "Enter Fare", hi: "किराया दर्ज करें" },
  { en: "Final Fare", hi: "अंतिम किराया" },
  { en: "Fare Locked", hi: "किराया तय हो गया" },
  { en: "Fare locked", hi: "किराया तय हो गया" },
  { en: "Go to Pickup", hi: "यात्री लेने जाएँ" },
  { en: "I Have Arrived", hi: "मैं पहुँच गया हूँ" },
  { en: "Arrived", hi: "पहुँच गए" },
  { en: "Generate OTP", hi: "ओटीपी बनाएँ" },
  { en: "Regenerate OTP", hi: "ओटीपी दोबारा बनाएँ" },
  { en: "Enter OTP", hi: "ओटीपी दर्ज करें" },
  { en: "Verify OTP", hi: "ओटीपी सत्यापित करें" },
  { en: "Start Ride", hi: "यात्रा शुरू करें" },
  { en: "Complete Ride", hi: "यात्रा पूरी करें" },
  { en: "Ride Completed", hi: "यात्रा पूरी हुई" },
  { en: "Payment", hi: "भुगतान" },
  { en: "Payments", hi: "भुगतान" },
  { en: "Payment History", hi: "भुगतान इतिहास" },
  { en: "Pay Online", hi: "ऑनलाइन भुगतान करें" },
  { en: "Cash Payment", hi: "नकद भुगतान" },
  { en: "Cash Received", hi: "नकद प्राप्त हुआ" },
  { en: "Payment Received", hi: "भुगतान प्राप्त हुआ" },
  { en: "Payment Successful", hi: "भुगतान सफल" },
  { en: "Payment Failed", hi: "भुगतान विफल" },
  { en: "Pay Now", hi: "अभी भुगतान करें" },
  { en: "Pay Later", hi: "बाद में भुगतान करें" },
  { en: "Wallet", hi: "वॉलेट" },
  { en: "Wallet & Withdraw", hi: "वॉलेट और निकासी" },
  { en: "Wallet Balance", hi: "वॉलेट शेष" },
  { en: "Available Balance", hi: "उपलब्ध शेष" },
  { en: "Total Earnings", hi: "कुल कमाई" },
  { en: "Total Earned", hi: "कुल कमाई" },
  { en: "Withdraw", hi: "निकासी" },
  { en: "Withdraw Money", hi: "राशि निकालें" },
  { en: "Withdrawal History", hi: "निकासी इतिहास" },
  { en: "UPI & Payment Settings", hi: "यूपीआई और भुगतान सेटिंग" },
  { en: "UPI ID", hi: "यूपीआई आईडी" },
  { en: "Bank Account", hi: "बैंक खाता" },
  { en: "Payout Method", hi: "भुगतान प्राप्ति तरीका" },
  { en: "Primary", hi: "मुख्य" },
  { en: "Platform Fee", hi: "प्लेटफ़ॉर्म शुल्क" },
  { en: "Platform Fee Due", hi: "बकाया प्लेटफ़ॉर्म शुल्क" },
  { en: "Driver Share", hi: "चालक का हिस्सा" },
  { en: "Commission", hi: "कमीशन" },
  { en: "Test Mode", hi: "परीक्षण मोड" },
  { en: "Test Mode ON", hi: "परीक्षण मोड चालू" },
  { en: "Test Mode OFF", hi: "परीक्षण मोड बंद" },
  { en: "Reset Platform Fee", hi: "प्लेटफ़ॉर्म शुल्क शून्य करें" },
  { en: "Pending", hi: "लंबित" },
  { en: "Approved", hi: "स्वीकृत" },
  { en: "Rejected", hi: "अस्वीकृत" },
  { en: "Approve", hi: "स्वीकृत करें" },
  { en: "Approve Driver", hi: "चालक स्वीकृत करें" },
  { en: "Reject Driver", hi: "चालक अस्वीकार करें" },
  { en: "Pending Drivers", hi: "लंबित चालक" },
  { en: "Approved Drivers", hi: "स्वीकृत चालक" },
  { en: "Driver Verification", hi: "चालक सत्यापन" },
  { en: "Check Documents", hi: "दस्तावेज़ जाँचें" },
  { en: "Documents", hi: "दस्तावेज़" },
  { en: "Document", hi: "दस्तावेज़" },
  { en: "Driving Licence", hi: "ड्राइविंग लाइसेंस" },
  { en: "Driving License", hi: "ड्राइविंग लाइसेंस" },
  { en: "Vehicle RC", hi: "वाहन आरसी" },
  { en: "Commercial Permit", hi: "व्यावसायिक परमिट" },
  { en: "Vehicle Photo", hi: "वाहन की फोटो" },
  { en: "Upload", hi: "अपलोड करें" },
  { en: "Choose File", hi: "फ़ाइल चुनें" },
  { en: "Verification Pending", hi: "सत्यापन लंबित" },
  { en: "Verification Approved", hi: "सत्यापन स्वीकृत" },
  { en: "Name", hi: "नाम" },
  { en: "Full Name", hi: "पूरा नाम" },
  { en: "Mobile Number", hi: "मोबाइल नंबर" },
  { en: "Phone Number", hi: "फ़ोन नंबर" },
  { en: "Email", hi: "ईमेल" },
  { en: "Password", hi: "पासवर्ड" },
  { en: "Vehicle Number", hi: "वाहन नंबर" },
  { en: "Vehicle Type", hi: "वाहन प्रकार" },
  { en: "Pickup", hi: "यात्रा शुरू" },
  { en: "Drop", hi: "गंतव्य" },
  { en: "Pickup Location", hi: "यात्रा शुरू करने की जगह" },
  { en: "Drop Location", hi: "गंतव्य" },
  { en: "Destination", hi: "गंतव्य" },
  { en: "Distance", hi: "दूरी" },
  { en: "Duration", hi: "समय" },
  { en: "Fare", hi: "किराया" },
  { en: "Status", hi: "स्थिति" },
  { en: "Date", hi: "तारीख" },
  { en: "Time", hi: "समय" },
  { en: "Today", hi: "आज" },
  { en: "Scheduled", hi: "निर्धारित" },
  { en: "Schedule Ride", hi: "यात्रा निर्धारित करें" },
  { en: "Schedule Booking", hi: "बुकिंग निर्धारित करें" },
  { en: "Notifications", hi: "सूचनाएँ" },
  { en: "Notification", hi: "सूचना" },
  { en: "No notifications", hi: "कोई सूचना नहीं" },
  { en: "No rides found", hi: "कोई यात्रा नहीं मिली" },
  { en: "No ride found", hi: "कोई यात्रा नहीं मिली" },
  { en: "No requests", hi: "कोई अनुरोध नहीं" },
  { en: "No data found", hi: "कोई जानकारी नहीं मिली" },
  { en: "Retry", hi: "फिर कोशिश करें" },
  { en: "Try Again", hi: "फिर कोशिश करें" },
  { en: "Success", hi: "सफल" },
  { en: "Error", hi: "त्रुटि" },
  { en: "Location", hi: "स्थान" },
  { en: "My Location", hi: "मेरी वर्तमान जगह" },
  { en: "Use Current Location", hi: "वर्तमान जगह उपयोग करें" },
  { en: "Current Location", hi: "वर्तमान जगह" },
  { en: "Live Location", hi: "सीधा स्थान" },
  { en: "Live Tracking", hi: "सीधी निगरानी" },
  { en: "Map", hi: "मानचित्र" },
  { en: "Customer Support", hi: "ग्राहक सहायता" },
  { en: "Emergency", hi: "आपातकाल" },
  { en: "SOS", hi: "आपात सहायता" },

  { en: "Welcome to HimRideG", hi: "HimRideG में आपका स्वागत है" },
  { en: "Back to HimRideG", hi: "HimRideG पर वापस" },
  { en: "Verified Drivers", hi: "सत्यापित चालक" },
  { en: "Transparent Fares", hi: "स्पष्ट किराया" },
  { en: "Live Ride Tracking", hi: "यात्रा की सीधी निगरानी" },
  { en: "Trusted and approved local drivers", hi: "विश्वसनीय और स्वीकृत स्थानीय चालक" },
  { en: "No hidden charges", hi: "कोई छिपा शुल्क नहीं" },
  { en: "Track your ride in real-time", hi: "अपनी यात्रा की सीधी स्थिति देखें" },
  { en: "Google account chooser", hi: "Google खाता चुनें" },
  { en: "Already registered?", hi: "पहले से पंजीकृत हैं?" },
  { en: "New to HimRideG?", hi: "HimRideG पर नए हैं?" },
  { en: "Create Account / Sign Up", hi: "खाता बनाएँ" },
  { en: "Continue with Google", hi: "Google से आगे बढ़ें" },
  { en: "Sign Up with Google", hi: "Google से खाता बनाएँ" },
  { en: "Verifying...", hi: "सत्यापन हो रहा है..." },
  { en: "How it works", hi: "यह कैसे काम करता है" },
  { en: "SAFE • RELIABLE • HIMACHAL", hi: "सुरक्षित • विश्वसनीय • हिमाचल" },
  { en: "Your journey. Our responsibility.", hi: "आपकी यात्रा। हमारी जिम्मेदारी।" },

  { en: "SECURE ADMINISTRATION", hi: "सुरक्षित प्रशासन" },
  { en: "Admin Login", hi: "प्रशासक लॉगिन" },
  { en: "Authorized HimRideG administrators only", hi: "केवल अधिकृत HimRideG प्रशासकों के लिए" },
  { en: "Admin Email", hi: "प्रशासक ईमेल" },
  { en: "Enter admin email", hi: "प्रशासक ईमेल दर्ज करें" },
  { en: "Enter admin password", hi: "प्रशासक पासवर्ड दर्ज करें" },
  { en: "Signing in...", hi: "लॉगिन हो रहा है..." },
  { en: "Login to Admin Panel →", hi: "प्रशासक पैनल में लॉगिन करें →" },
  { en: "← Back to www.himrideg.com", hi: "← www.himrideg.com पर वापस" },
  { en: "HimRideG protected management access • Customer login is separate", hi: "HimRideG सुरक्षित प्रबंधन प्रवेश • ग्राहक लॉगिन अलग है" },

  { en: "Overview", hi: "सारांश" },
  { en: "Bookings", hi: "बुकिंग" },
  { en: "All Bookings", hi: "सभी बुकिंग" },
  { en: "All Rides", hi: "सभी यात्राएँ" },
  { en: "Total Rides", hi: "कुल यात्राएँ" },
  { en: "Total Drivers", hi: "कुल चालक" },
  { en: "Total Customers", hi: "कुल ग्राहक" },
  { en: "Online Drivers", hi: "ऑनलाइन चालक" },
  { en: "Pending Approvals", hi: "लंबित स्वीकृतियाँ" },
  { en: "Driver Management", hi: "चालक प्रबंधन" },
  { en: "Customer Management", hi: "ग्राहक प्रबंधन" },
  { en: "Booking Management", hi: "बुकिंग प्रबंधन" },
  { en: "System Logs", hi: "सिस्टम रिकॉर्ड" },
  { en: "Admin Tools", hi: "प्रशासक उपकरण" },
  { en: "View Details", hi: "विवरण देखें" },
  { en: "Details", hi: "विवरण" },
  { en: "Actions", hi: "कार्रवाई" },
  { en: "Search driver", hi: "चालक खोजें" },
  { en: "Search customer", hi: "ग्राहक खोजें" },
  { en: "Search rides", hi: "यात्राएँ खोजें" },
  { en: "All", hi: "सभी" },

  { en: "Basic Info", hi: "मूल जानकारी" },
  { en: "Complete your profile", hi: "अपनी प्रोफ़ाइल पूरी करें" },
  { en: "Continue to Dashboard", hi: "डैशबोर्ड पर जाएँ" },
  { en: "Save & Continue", hi: "सहेजें और आगे बढ़ें" },
  { en: "Driver Onboarding", hi: "चालक पंजीकरण" },
  { en: "Complete Driver Profile", hi: "चालक प्रोफ़ाइल पूरी करें" },
  { en: "Submit for Verification", hi: "सत्यापन के लिए जमा करें" },
  { en: "Waiting for approval", hi: "स्वीकृति की प्रतीक्षा है" },
  { en: "Your account is under review", hi: "आपका खाता जाँच में है" },

  { en: "Add UPI", hi: "यूपीआई जोड़ें" },
  { en: "Add Bank Account", hi: "बैंक खाता जोड़ें" },
  { en: "Set as Primary", hi: "मुख्य बनाएँ" },
  { en: "Remove", hi: "हटाएँ" },
  { en: "Amount", hi: "राशि" },
  { en: "Transaction", hi: "लेन-देन" },
  { en: "Transactions", hi: "लेन-देन" },
  { en: "Transaction ID", hi: "लेन-देन आईडी" },
  { en: "Reference", hi: "संदर्भ" },
  { en: "Driver Earnings", hi: "चालक कमाई" },
  { en: "Earnings", hi: "कमाई" },
  { en: "Net Earnings", hi: "शुद्ध कमाई" },
  { en: "Gross Fare", hi: "कुल किराया" },
  { en: "Direct UPI", hi: "सीधा यूपीआई" },
  { en: "Cash", hi: "नकद" },
  { en: "Online Payment", hi: "ऑनलाइन भुगतान" },
  // V85_SCREENSHOT_AND_DASHBOARD_GAPS
  { en: "Online raho, ride accept karo aur apna final fare khud decide karo.", hi: "ऑनलाइन रहें, यात्रा स्वीकार करें और अपना अंतिम किराया स्वयं तय करें।" },
  { en: "Approved Driver", hi: "स्वीकृत चालक" },
  { en: "Driver Summary", hi: "चालक सारांश" },
  { en: "LIVE ROUTE", hi: "लाइव मार्ग" },
  { en: "Live Route", hi: "लाइव मार्ग" },
  { en: "Route Map", hi: "मार्ग नक्शा" },
  { en: "TODAY'S SUMMARY", hi: "आज का सारांश" },
  { en: "Today's Summary", hi: "आज का सारांश" },
  { en: "Waiting for New Ride", hi: "नई यात्रा की प्रतीक्षा" },
  { en: "Waiting for Ride", hi: "यात्रा की प्रतीक्षा" },
  { en: "Online raho. Nayi customer booking aur koi assigned Active Ride isi panel me dikhai degi.", hi: "ऑनलाइन रहें। नई ग्राहक बुकिंग और कोई निर्धारित सक्रिय यात्रा इसी पैनल में दिखाई देगी।" },
  { en: "New Ride", hi: "नई यात्रा" },
  { en: "New Booking", hi: "नई बुकिंग" },
  { en: "Assigned Ride", hi: "निर्धारित यात्रा" },
  { en: "Driver Status", hi: "चालक स्थिति" },
  { en: "Available Driver", hi: "उपलब्ध चालक" },
  { en: "Approved", hi: "स्वीकृत" },
  { en: "Route", hi: "मार्ग" },
  { en: "Summary", hi: "सारांश" },
  { en: "Total Trips", hi: "कुल यात्राएँ" },
  { en: "Payment Waiting", hi: "भुगतान की प्रतीक्षा" },
  { en: "No Ride", hi: "कोई यात्रा नहीं" },
  { en: "COMING SOON", hi: "जल्द आ रहा है" },
  { en: "Online — UPI", hi: "ऑनलाइन — यूपीआई" },
  { en: "RIDE PAYMENT", hi: "यात्रा भुगतान" },
  { en: "Pay completed ride", hi: "पूरी हुई यात्रा का भुगतान करें" },
  { en: "View completed rides →", hi: "पूरी हुई यात्राएँ देखें →" },
  { en: "Locked Fare", hi: "तय किराया" },
  { en: "Payment Center", hi: "भुगतान केंद्र" },
  { en: "Payment Methods", hi: "भुगतान के तरीके" },
  { en: "Current Ride", hi: "वर्तमान यात्रा" },
  { en: "Your Driver", hi: "आपका चालक" },
  { en: "Driver is on the way", hi: "चालक रास्ते में है" },
  { en: "Where do you want to go?", hi: "आप कहाँ जाना चाहते हैं?" },
  { en: "Book your ride", hi: "अपनी यात्रा बुक करें" },
  { en: "Mobile par UPI app open hogi. Desktop par UPI QR scan karke payment ki ja sakti hai. Amount customer type nahi karega — locked fare automatically payment order me jayega.", hi: "मोबाइल पर यूपीआई ऐप खुलेगी। डेस्कटॉप पर यूपीआई क्यूआर स्कैन करके भुगतान किया जा सकता है। राशि ग्राहक को दर्ज नहीं करनी होगी — तय किराया अपने-आप भुगतान में जाएगा।" },
  { en: "Ride complete hone ke baad customer Cash select kar sakta hai. Driver ko locked fare cash dene ke baad assigned driver payment receive confirm karega.", hi: "यात्रा पूरी होने के बाद ग्राहक नकद भुगतान चुन सकता है। चालक को तय किराया नकद देने के बाद वही चालक भुगतान प्राप्त होने की पुष्टि करेगा।" },
  { en: "Payment button driver ke ride complete karne ke baad hi enable hoga. Final locked fare ke bina payment start nahi hogi.", hi: "भुगतान बटन चालक द्वारा यात्रा पूरी करने के बाद ही सक्रिय होगा। अंतिम तय किराए के बिना भुगतान शुरू नहीं होगा।" },
  { en: "ADMIN CONTROL", hi: "प्रशासन नियंत्रण" },
  { en: "Dashboard Overview", hi: "डैशबोर्ड सारांश" },
  { en: "Manage Drivers", hi: "चालक प्रबंधित करें" },
  { en: "Manage Customers", hi: "ग्राहक प्रबंधित करें" },
  { en: "Manage Rides", hi: "यात्राएँ प्रबंधित करें" },
  { en: "System Status", hi: "सिस्टम स्थिति" },
  { en: "Quick Actions", hi: "त्वरित कार्रवाई" },
  { en: "No records found", hi: "कोई रिकॉर्ड नहीं मिला" },
  // V88_DEEP_LANGUAGE_ENTRIES
  { en: "Driver Earnings", hi: "ड्राइवर कमाई" },
  { en: "Earnings & Platform Fee", hi: "कमाई और प्लेटफॉर्म फीस", aliases: ["कमाई और प्लेटफॉर्म फीस"] },
  { en: "Outstanding Platform Fee", hi: "बकाया प्लेटफॉर्म फीस", aliases: ["बकाया प्लेटफॉर्म फीस"] },
  { en: "Test Mode On", hi: "टेस्ट मोड चालू", aliases: ["टेस्ट मोड चालू"] },
  { en: "New Rides Blocked", hi: "नई Ride बंद", aliases: ["नई Ride बंद"] },
  { en: "Rides Available", hi: "Ride चालू", aliases: ["Ride चालू"] },
  { en: "Fee Clear ✓", hi: "फीस साफ ✓", aliases: ["फीस साफ ✓"] },
  { en: "This is a test account. Platform fee blocking will not apply to new Rides. Turn off Test Mode from Admin after testing is complete.", hi: "यह परीक्षण खाता है। नई Ride लेने पर प्लेटफॉर्म फीस का लॉक लागू नहीं होगा। टेस्ट पूरा होने पर Admin से टेस्ट मोड बंद करें।" },
  { en: "Pay your outstanding platform fee before accepting a new Ride. New Rides cannot be accepted when the outstanding fee is ₹100 or more.", hi: "नई Ride लेने के लिए पहले अपनी बकाया प्लेटफॉर्म फीस जमा करें। बकाया फीस ₹100 या उससे ज्यादा होने पर नई Ride स्वीकार नहीं होगी।" },
  { en: "Your outstanding platform fee is below ₹100, so you can continue taking new Rides. Pay the platform fee on time to avoid interruption.", hi: "बकाया प्लेटफॉर्म फीस ₹100 से कम है, इसलिए आप नई Ride लेते रह सकते हैं। बिना रुकावट Ride लेने के लिए समय पर प्लेटफॉर्म फीस जमा करें।" },
  { en: "Your platform fee is fully clear. You can take new Rides.", hi: "आपकी प्लेटफॉर्म फीस पूरी तरह साफ है। आप नई Ride ले सकते हैं।" },
  { en: "This is a test account. Platform fee blocking is currently disabled.", hi: "यह परीक्षण खाता है। प्लेटफॉर्म फीस लॉक अभी लागू नहीं होगा।" },
  { en: "Platform Fee Paid", hi: "जमा प्लेटफॉर्म फीस", aliases: ["जमा प्लेटफॉर्म फीस"] },
  { en: "Primary Receiving Account", hi: "पैसे प्राप्त करने का मुख्य खाता", aliases: ["पैसे प्राप्त करने का मुख्य खाता"] },
  { en: "Primary Bank Account", hi: "मुख्य बैंक खाता", aliases: ["मुख्य बैंक खाता"] },
  { en: "Primary UPI", hi: "मुख्य UPI", aliases: ["मुख्य UPI"] },
  { en: "No account selected", hi: "कोई खाता चुना नहीं", aliases: ["कोई खाता चुना नहीं"] },
  { en: "Add an account from the App/Website UPI & Bank Settings", hi: "App/Website की UPI और बैंक सेटिंग्स से खाता जोड़ें", aliases: ["App/Website के UPI और बैंक सेटिंग्स से खाता जोड़ें"] },
  { en: "Manage", hi: "मैनेज करें", aliases: ["मैनेज करें","Manage"] },
  { en: "Add", hi: "जोड़ें", aliases: ["जोड़ें"] },
  { en: "UPI & Bank Settings", hi: "UPI और बैंक सेटिंग्स", aliases: ["UPI और बैंक सेटिंग्स"] },
  { en: "Customer Direct UPI/Cash fare goes to the Driver and HimRideG tracks only a 5% platform fee. After RazorpayX is enabled, automatic payouts will go to the selected primary account.", hi: "Customer का Direct UPI/Cash किराया Driver को मिलेगा और HimRideG केवल 5% प्लेटफॉर्म फीस ट्रैक करेगा। RazorpayX चालू होने के बाद अपने आप भुगतान इसी चुने हुए मुख्य खाते पर जाएगा।", aliases: ["Customer का Direct UPI/Cash किराया Driver को मिलेगा और HimRideG केवल 5% प्लेटफॉर्म फीस ट्रैक करेगा। RazorpayX चालू होने के बाद अपने आप भुगतान इसी चुने हुए मुख्य खाते पर जाएगा।","Customer का Direct UPI/Cash किराया Driver को मिलेगा और HimRideG केवल 10% प्लेटफॉर्म फीस ट्रैक करेगा। RazorpayX चालू होने के बाद अपने आप भुगतान इसी चुने हुए मुख्य खाते पर जाएगा।"] },
  { en: "Updating…", hi: "अपडेट हो रहा है…", aliases: ["अपडेट हो रहा है…"] },
  { en: "DRIVER ACCOUNT", hi: "चालक खाता" },
  { en: "RECEIVING MONEY", hi: "राशि प्राप्ति" },
  { en: "Primary Payout Account", hi: "मुख्य भुगतान खाता" },
  { en: "After an online Ride payment is verified, the HimRideG platform fee is deducted. When RazorpayX live access is available, the payout will be processed to the selected Primary account.", hi: "ऑनलाइन Ride भुगतान सत्यापित होने के बाद HimRideG प्लेटफॉर्म फीस काटी जाती है। RazorpayX लाइव उपलब्ध होने पर भुगतान चुने हुए मुख्य खाते में भेजा जाएगा।", aliases: ["Online ride payment verify hone ke baad HimRideG platform fee deduct hoti hai. RazorpayX live access available ho to payout selected Primary account par process hoga."] },
  { en: "No primary account", hi: "कोई मुख्य खाता नहीं" },
  { en: "UPI Account", hi: "UPI खाता" },
  { en: "Add UPI or bank account below", hi: "नीचे UPI या बैंक खाता जोड़ें" },
  { en: "PRIMARY", hi: "मुख्य" },
  { en: "Add payment method", hi: "भुगतान तरीका जोड़ें" },
  { en: "Add UPI ID", hi: "UPI ID जोड़ें" },
  { en: "Open your UPI app, copy your UPI ID, then paste it here. HimRideG never reads a UPI ID silently from another app.", hi: "अपना UPI ऐप खोलें, UPI ID कॉपी करें और यहाँ पेस्ट करें। HimRideG किसी दूसरे ऐप से UPI ID बिना अनुमति नहीं पढ़ता।", aliases: ["Apni UPI app kholo, UPI ID copy karo, phir yahan paste karo. HimRideG doosri app se UPI ID silently read nahi karta."] },
  { en: "Save UPI", hi: "UPI सहेजें" },
  { en: "Saving...", hi: "सहेजा जा रहा है..." },
  { en: "Account Holder Name", hi: "खाताधारक का नाम" },
  { en: "Bank Name", hi: "बैंक का नाम" },
  { en: "Account Number", hi: "खाता संख्या" },
  { en: "Confirm Account Number", hi: "खाता संख्या की पुष्टि करें" },
  { en: "Name as per bank", hi: "बैंक रिकॉर्ड के अनुसार नाम" },
  { en: "Bank name", hi: "बैंक का नाम" },
  { en: "Account number", hi: "खाता संख्या" },
  { en: "Re-enter account number", hi: "खाता संख्या दोबारा दर्ज करें" },
  { en: "Save Bank Account", hi: "बैंक खाता सहेजें" },
  { en: "Payment Accounts", hi: "भुगतान खाते" },
  { en: "Loading saved accounts…", hi: "सहेजे गए खाते लोड हो रहे हैं…" },
  { en: "Bank Account", hi: "बैंक खाता" },
  { en: "Account", hi: "खाता" },
  { en: "Make Primary Receiving Account", hi: "मुख्य राशि प्राप्ति खाता बनाएँ" },
  { en: "Future automatic payouts will go to this Primary account.", hi: "भविष्य के स्वचालित भुगतान इसी मुख्य खाते में जाएंगे।", aliases: ["Future automatic payouts is Primary account par jayenge."] },
  { en: "Delete / Remove", hi: "हटाएँ" },
  { en: "No UPI or bank account is saved yet.", hi: "अभी कोई UPI या बैंक खाता सहेजा नहीं गया है।", aliases: ["Abhi koi UPI ya bank account saved nahi hai."] },
  { en: "Bank/UPI details will be used for payouts. HimRideG never asks for your UPI PIN, OTP or bank password.", hi: "Bank/UPI विवरण भुगतान के लिए उपयोग होंगे। HimRideG कभी UPI PIN, OTP या बैंक पासवर्ड नहीं मांगता।", aliases: ["Bank/UPI details payout ke liye use hongi. UPI PIN, OTP ya bank password HimRideG kabhi nahi maangta."] },
  { en: "UPI app did not open. Paste the UPI ID manually.", hi: "UPI ऐप नहीं खुला। UPI ID को स्वयं पेस्ट करें।", aliases: ["UPI app open nahi hui. UPI ID manually paste karein."] },
  { en: "Enter a valid UPI ID, for example name@upi.", hi: "मान्य UPI ID दर्ज करें, जैसे name@upi।", aliases: ["Valid UPI ID enter karein, jaise name@upi."] },
  { en: "UPI receiving method saved.", hi: "UPI प्राप्ति तरीका सहेजा गया।", aliases: ["UPI receiving method save ho gaya."] },
  { en: "UPI could not be saved.", hi: "UPI सहेजा नहीं जा सका।", aliases: ["UPI save nahi hui."] },
  { en: "Account holder name is required.", hi: "खाताधारक का नाम आवश्यक है।", aliases: ["Account holder name required hai."] },
  { en: "Bank name is required.", hi: "बैंक का नाम आवश्यक है।", aliases: ["Bank name required hai."] },
  { en: "Enter a valid account number and IFSC.", hi: "मान्य खाता संख्या और IFSC दर्ज करें।", aliases: ["Valid account number aur IFSC enter karein."] },
  { en: "Account number and confirmation do not match.", hi: "खाता संख्या और पुष्टि मेल नहीं खाते।", aliases: ["Account number aur confirm account number match nahi karte."] },
  { en: "Bank account saved.", hi: "बैंक खाता सहेजा गया।", aliases: ["Bank account save ho gaya."] },
  { en: "Bank account could not be saved.", hi: "बैंक खाता सहेजा नहीं जा सका।", aliases: ["Bank account save nahi hua."] },
  { en: "Primary receiving account updated.", hi: "मुख्य राशि प्राप्ति खाता अपडेट हुआ।", aliases: ["Primary receiving account update ho gaya."] },
  { en: "Primary account could not be changed.", hi: "मुख्य खाता बदला नहीं जा सका।", aliases: ["Primary account change nahi hua."] },
  { en: "Remove this payout method?", hi: "क्या यह भुगतान तरीका हटाना है?", aliases: ["Is payout method ko remove karna hai?"] },
  { en: "Payment method removed.", hi: "भुगतान तरीका हटा दिया गया।", aliases: ["Payment method remove ho gaya."] },
  { en: "Payment method could not be removed.", hi: "भुगतान तरीका हटाया नहीं जा सका।", aliases: ["Payment method remove nahi hua."] },
  { en: "DRIVER HISTORY", hi: "चालक इतिहास" },
  { en: "Fare, Platform Fee, Payment and Driver Net", hi: "किराया, प्लेटफॉर्म फीस, भुगतान और चालक की शुद्ध कमाई", aliases: ["Fare, Platform Fee, Payment aur Driver Net"] },
  { en: "Net", hi: "शुद्ध" },
  { en: "Fee Due", hi: "बकाया फीस" },
  { en: "Completed, Cancelled and Previous Rides", hi: "पूर्ण, रद्द और पिछली Rides", aliases: ["Completed, Cancelled aur Previous Rides"] },
  { en: "Total", hi: "कुल" },
  { en: "Today", hi: "आज" },
  { en: "This Month", hi: "इस महीने" },
  { en: "Total Fare", hi: "कुल किराया" },
  { en: "Driver Net", hi: "चालक की शुद्ध कमाई" },
  { en: "Received ✓", hi: "प्राप्त ✓" },
  { en: "Payment Method", hi: "भुगतान तरीका" },
  { en: "Driver UPI", hi: "चालक UPI" },
  { en: "HimRideG Online", hi: "HimRideG ऑनलाइन" },
  { en: "Paid ✓", hi: "भुगतान हुआ ✓" },
  { en: "Date & Time", hi: "तारीख और समय" },
  { en: "Distance", hi: "दूरी" },
  { en: "Payment / Status", hi: "भुगतान / स्थिति" },
  { en: "No earning record for this filter.", hi: "इस फ़िल्टर में अभी कमाई का कोई रिकॉर्ड नहीं है।", aliases: ["Is filter me abhi earning record nahi hai."] },
  { en: "No Ride for this filter.", hi: "इस फ़िल्टर में कोई Ride नहीं है।", aliases: ["Is filter me koi ride nahi hai."] },
  { en: "Driver UPI is not available", hi: "चालक UPI उपलब्ध नहीं है", aliases: ["Driver UPI available nahi hai"] },
  { en: "Driver UPI could not be loaded", hi: "चालक UPI लोड नहीं हो सका", aliases: ["Driver UPI load nahi hua"] },
  { en: "UPI app did not open. Copy the UPI ID and make the payment manually.", hi: "UPI ऐप नहीं खुला। UPI ID कॉपी करके स्वयं भुगतान करें।", aliases: ["UPI app open nahi hui. UPI ID copy karke manually payment karein."] },
  { en: "Payment confirmation could not be sent to the Driver", hi: "भुगतान पुष्टि चालक को नहीं भेजी जा सकी", aliases: ["Payment confirmation driver ko nahi bheji ja saki"] },
  { en: "Payment confirmation could not be sent", hi: "भुगतान पुष्टि नहीं भेजी जा सकी", aliases: ["Payment confirmation nahi bheji ja saki"] },
  { en: "Loading Driver UPI…", hi: "चालक UPI लोड हो रहा है…", aliases: ["Driver UPI loading…"] },
  { en: "Pay Driver Direct UPI", hi: "चालक को सीधे UPI से भुगतान करें" },
  { en: "Until RazorpayX approval, you can pay the fare directly to the Driver's saved UPI.", hi: "RazorpayX स्वीकृति तक किराया चालक के सहेजे हुए UPI पर सीधे भुगतान किया जा सकता है।", aliases: ["RazorpayX approval tak fare seedha driver ke saved UPI par pay kar sakte hain."] },
  { en: "DIRECT DRIVER UPI", hi: "सीधा चालक UPI" },
  { en: "Copied ✓", hi: "कॉपी हुआ ✓" },
  { en: "Copy UPI", hi: "UPI कॉपी करें" },
  { en: "Informing the Driver…", hi: "चालक को बताया जा रहा है…", aliases: ["Driver ko bata rahe hain…"] },
  { en: "Press “I Paid” only after the payment is successful in your UPI app. Payment becomes final only after the Driver checks the amount in their account and confirms it.", hi: "UPI ऐप में भुगतान सफल होने के बाद ही “मैंने भुगतान किया” दबाएँ। भुगतान तभी अंतिम होगा जब चालक अपने खाते में राशि जाँचकर पुष्टि करेगा।", aliases: ["Sirf UPI app me payment successful hone ke baad “I Paid” dabayein. Payment tabhi final hogi jab driver apne account me amount check karke confirm karega."] },
  { en: "Confirming…", hi: "पुष्टि हो रही है…" },
  { en: "Confirm payment only after physically receiving the cash. Customer response is not required.", hi: "नकद वास्तव में मिलने के बाद ही पुष्टि करें। ग्राहक की प्रतिक्रिया आवश्यक नहीं है।", aliases: ["Cash physically milne ke baad hi confirm karein. Customer response required nahi hai."] },
  { en: "Cash selected by customer", hi: "ग्राहक ने नकद चुना" },
  { en: "Waiting for customer", hi: "ग्राहक की प्रतीक्षा" },
  { en: "Payment complete", hi: "भुगतान पूर्ण" },
  { en: "Close payment status", hi: "भुगतान स्थिति बंद करें" },
  { en: "Fare accepted. GO TO PICKUP is now enabled for the Driver.", hi: "किराया स्वीकार हो गया। चालक के लिए GO TO PICKUP अब सक्रिय है।", aliases: ["Fare accept ho gaya. Driver ka GO TO PICKUP ab enabled hai."] },
  { en: "Final Fare Sync Recovery", hi: "अंतिम किराया सिंक सुधार" },
  { en: "The Driver's final fare amount did not sync. The Driver must resend the FINAL fare. ₹0 will never be shown for Accept/Reject.", hi: "चालक का अंतिम किराया सिंक नहीं हुआ। चालक को FINAL किराया दोबारा भेजना होगा। Accept/Reject के लिए ₹0 कभी नहीं दिखाया जाएगा।", aliases: ["Driver final fare amount sync nahi hua. Driver ko FINAL fare resend karna hoga. ₹0 ko Accept/Reject ke liye kabhi show nahi kiya jayega."] },
  { en: "Driver FINAL Fare", hi: "चालक का FINAL किराया" },
  { en: "This is the Driver's final offer. You can now only Accept or Reject it. Accepting locks the fare and enables GO TO PICKUP for the Driver.", hi: "यह चालक का अंतिम प्रस्ताव है। अब केवल Accept या Reject किया जा सकता है। Accept करने पर किराया तय होगा और चालक के लिए GO TO PICKUP सक्रिय होगा।", aliases: ["Ye driver ka final offer hai. Ab sirf Accept ya Reject kar sakte hain. Accept par fare lock hoga aur driver ka GO TO PICKUP enable hoga."] },
  { en: "One-Time Counter Sent", hi: "एक बार का काउंटर भेजा गया" },
  { en: "Waiting for the Driver's FINAL fare... Counter Offer is no longer available.", hi: "चालक के FINAL किराए की प्रतीक्षा है... अब Counter Offer दोबारा उपलब्ध नहीं होगा।", aliases: ["Waiting for driver FINAL fare... Counter Offer ab dobara available nahi hoga."] },
  { en: "Driver Fare", hi: "चालक किराया" },
  { en: "If you like the fare, Accept it. You can Reject it or send one Counter Offer.", hi: "किराया ठीक लगे तो Accept करें। आप Reject कर सकते हैं या एक बार Counter Offer भेज सकते हैं।", aliases: ["Fare pasand hai to Accept karein. Reject kar sakte hain, ya ek baar Counter Offer bhej sakte hain."] },
  { en: "Counter Offer", hi: "काउंटर प्रस्ताव" },
  { en: "One-time counter fare (₹)", hi: "एक बार का काउंटर किराया (₹)" },
  { en: "A Counter can be sent only once. After the Counter, the Driver will send one FINAL fare.", hi: "काउंटर केवल एक बार भेजा जा सकता है। इसके बाद चालक एक FINAL किराया भेजेगा।", aliases: ["Counter sirf ek baar bhej sakte hain. Counter ke baad driver ek FINAL fare bhejega."] },
  { en: "Fare Rejected", hi: "किराया अस्वीकार किया गया" },
  { en: "Searching for a new nearby Driver.", hi: "नया नज़दीकी चालक खोजा जा रहा है।", aliases: ["Naya nearby driver search ho raha hai."] },
  { en: "Waiting for Driver Fare", hi: "चालक के किराए की प्रतीक्षा" },
  { en: "Accept / Reject / Counter will appear here as soon as the Driver sends the initial fare.", hi: "चालक प्रारंभिक किराया भेजते ही Accept / Reject / Counter यहाँ दिखाई देगा।", aliases: ["Driver initial fare bhejte hi Accept / Reject / Counter yahin dikhega."] },
  { en: "Very poor", hi: "बहुत खराब", aliases: ["Bahut bura"] },
  { en: "Poor", hi: "खराब", aliases: ["Theek nahi tha"] },
  { en: "Okay", hi: "ठीक", aliases: ["Theek tha"] },
  { en: "Good", hi: "अच्छा", aliases: ["Achha tha"] },
  { en: "Excellent", hi: "बहुत अच्छा", aliases: ["Bahut achha!"] },
  { en: "Ride Complete!", hi: "Ride पूरी हुई!" },
  { en: "Total Fare", hi: "कुल किराया" },
  { en: "Write a comment (optional)...", hi: "टिप्पणी लिखें (वैकल्पिक)...", aliases: ["Koi comment likhein (optional)..."] },
  { en: "Please give a star rating", hi: "कृपया स्टार रेटिंग दें", aliases: ["Kripya star rating zaroor dein"] },
  { en: "Rating could not be submitted", hi: "रेटिंग जमा नहीं हो सकी", aliases: ["Rating submit nahi ho saki"] },
  { en: "Submitting Rating...", hi: "रेटिंग जमा हो रही है...", aliases: ["Submit ho raha hai..."] },
  { en: "Submit Rating", hi: "रेटिंग जमा करें", aliases: ["Rating Submit Karein"] },
  { en: "Do it later", hi: "बाद में करें", aliases: ["Baad mein karein"] },
];

const aliasMap = (() => {
  const map = new Map();
  // V90_EXTRA_ENTRIES — new entries first, so existing ENTRIES still win;
  // EN_FIXES last: old entries whose English text was Hinglish.
  for (const entry of [...EXTRA_ENTRIES, ...ENTRIES, ...EN_FIXES]) {
    const aliases = [entry.en, entry.hi, ...(entry.aliases || [])];
    for (const alias of aliases) {
      map.set(normalize(alias), entry);
    }
  }
  return map;
})();

function normalize(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function getStoredLanguage() {
  // V90_STORED_LANGUAGE — en / hi / hinglish (was en / hi)
  return cleanWebLanguage(localStorage.getItem(STORAGE_KEY));
}

function shouldSkip(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE
    ? node
    : node?.parentElement;

  if (!element) return true;
  // V90_SKIP_PICKER — the picker writes each language in its own script
  if (element.closest("script,style,noscript,code,pre,.appLanguageToggle,.webLanguagePicker")) return true;
  // V90_MANAGED_ROOTS — in Hinglish mode home/public pages are translated too
  if (CURRENT_WEB_LANGUAGE !== "hinglish" && MANAGED_ROOTS.some((selector) => element.closest(selector))) return true;
  return false;
}

function dynamicTranslation(source, language) {
  // V90_HINGLISH_TRANSLATION — Hinglish = the English result, then English -> Hinglish
  if (language === "hinglish") return toHinglish(dynamicTranslation(source, "en"));
  const value = String(source || "").trim();
  if (!value) return value;

  const exact = aliasMap.get(normalize(value));
  if (exact) return language === "hi" ? exact.hi : exact.en;

  // V84_DECORATED_TEXT_TRANSLATION
  // Preserve arrows / emoji around a normal UI label without changing layout.
  const decorated = value.match(/^([^A-Za-z0-9\u0900-\u097F₹]*)(.*?)([^A-Za-z0-9\u0900-\u097F%₹)]*)$/u);
  if (decorated) {
    const decoratedEntry = aliasMap.get(normalize(decorated[2]));
    if (decoratedEntry) {
      const translatedCore = language === "hi" ? decoratedEntry.hi : decoratedEntry.en;
      return decorated[1] + translatedCore + decorated[3];
    }
  }

  // V90_EXTRA_PATTERNS — Hinglish source text with a changing value
  const v90Pattern = translateExtraPattern(value, language);
  if (v90Pattern !== null) return v90Pattern;

  const patterns = [
    // V88_DYNAMIC_LANGUAGE_PATTERNS
    { re: /^Aapki ride successfully complete ho gayi\. (.+) ko rate karein\.$/i, en: (m) => "Your Ride was completed successfully. Rate " + m[1] + ".", hi: (m) => "आपकी Ride सफलतापूर्वक पूरी हुई। " + m[1] + " को रेट करें।" },
    { re: /^Cash Received\s*(₹[\d,.]+)$/i, en: (m) => "Cash Received " + m[1], hi: (m) => "नकद प्राप्त " + m[1] },
    { re: /^Open UPI App · Pay\s*(₹[\d,.]+)$/i, en: (m) => "Open UPI App · Pay " + m[1], hi: (m) => "UPI ऐप खोलें · " + m[1] + " भुगतान करें" },
    { re: /^I Paid\s*(₹[\d,.]+)\s*· Driver Verify Kare$/i, en: (m) => "I Paid " + m[1] + " · Driver Verify", hi: (m) => "मैंने " + m[1] + " भुगतान किया · चालक सत्यापित करे" },
    { re: /^प्लेटफॉर्म फीस ₹([\d,.]+) जमा करें$/i, en: (m) => "Pay Platform Fee ₹" + m[1], hi: (m) => "प्लेटफॉर्म फीस ₹" + m[1] + " जमा करें" },
    { re: /^(\d+) star$/i, en: (m) => m[1] + " star", hi: (m) => m[1] + " स्टार" },
    // V85_NAMASTE_DYNAMIC
    {
      re: /^Namaste,?\s+(.+)$/i,
      en: (m) => `Namaste, ${m[1]}`,
      hi: (m) => `नमस्ते, ${m[1]}`
    },
  // V84_AMOUNT_ACTION_PATTERNS
    {
      re: /^(?:✅\s*)?Accept\s*₹\s*([\d,.]+)$/i,
      en: (m) => "Accept ₹" + m[1],
      hi: (m) => "स्वीकार करें ₹" + m[1]
    },
    {
      re: /^(?:❌\s*)?Reject$/i,
      en: () => "Reject",
      hi: () => "अस्वीकार करें"
    },
    {
      re: /^Final Fare\s*₹\s*([\d,.]+)$/i,
      en: (m) => "Final Fare ₹" + m[1],
      hi: (m) => "अंतिम किराया ₹" + m[1]
    },
    {
      re: /^Fare\s*₹\s*([\d,.]+)$/i,
      en: (m) => "Fare ₹" + m[1],
      hi: (m) => "किराया ₹" + m[1]
    },
    {
      re: /^Welcome,?\s+(.+)$/i,
      en: (m) => `Welcome, ${m[1]}`,
      hi: (m) => `स्वागत है, ${m[1]}`
    },
    {
      re: /^Hello\s+(.+)$/i,
      en: (m) => `Hello ${m[1]}`,
      hi: (m) => `नमस्ते ${m[1]}`
    },
    {
      re: /^Payment Received\s*₹\s*([\d,.]+)$/i,
      en: (m) => `Payment Received ₹${m[1]}`,
      hi: (m) => `भुगतान प्राप्त हुआ ₹${m[1]}`
    },
    {
      re: /^Final fare\s*₹\s*([\d,.]+)\s*locked$/i,
      en: (m) => `Final fare ₹${m[1]} locked`,
      hi: (m) => `अंतिम किराया ₹${m[1]} तय हो गया`
    },
    {
      re: /^Platform Fee\s*\((\d+(?:\.\d+)?)%\)$/i,
      en: (m) => `Platform Fee (${m[1]}%)`,
      hi: (m) => `प्लेटफ़ॉर्म शुल्क (${m[1]}%)`
    },
    {
      re: /^Driver Share\s*\((\d+(?:\.\d+)?)%\)$/i,
      en: (m) => `Driver Share (${m[1]}%)`,
      hi: (m) => `चालक का हिस्सा (${m[1]}%)`
    },
    {
      re: /^(\d+)\s+rides?$/i,
      en: (m) => `${m[1]} rides`,
      hi: (m) => `${m[1]} यात्राएँ`
    },
    {
      re: /^Ride\s*#?\s*(.+)$/i,
      en: (m) => `Ride #${m[1].replace(/^#/, "")}`,
      hi: (m) => `यात्रा #${m[1].replace(/^#/, "")}`
    }
  ];

  for (const item of patterns) {
    const match = value.match(item.re);
    if (match) return language === "hi" ? item.hi(match) : item.en(match);
  }

  const aliases = [
    ["login nahi ho paya", "login could not be completed", "लॉगिन नहीं हो सका"],
    ["dobara try karo", "try again", "फिर कोशिश करें"],
    ["valid 10 digit mobile number enter karo", "enter a valid 10 digit mobile number", "मान्य 10 अंकों का मोबाइल नंबर दर्ज करें"],
    ["google login abhi ready nahi hai", "google login is not ready yet", "Google लॉगिन अभी तैयार नहीं है"],
    ["google credential nahi mila", "google credential was not received", "Google पहचान जानकारी नहीं मिली"],
    ["account nahi hai", "account does not match", "खाता मेल नहीं खाता"],
    ["waiting for response", "waiting for response", "जवाब की प्रतीक्षा है"],
    ["waiting for new request", "waiting for new request", "नए अनुरोध की प्रतीक्षा है"]
  ];

  const lower = value.toLowerCase();
  for (const [needle, en, hi] of aliases) {
    if (lower === needle) return language === "hi" ? hi : en;
  }

  return value;
}

function translateTextNode(node, language, originals) {
  // V88_REACT_DYNAMIC_TEXT_SOURCE
  // V90_RESTORE_TEXT — leaving Hinglish: give home/public text back to React's copy
  if (node && CURRENT_WEB_LANGUAGE !== "hinglish" && isInManagedRoot(node)) {
    const saved = originals.get(node);
    if (saved && typeof saved === "object" && saved.lastApplied !== null && node.nodeValue === saved.lastApplied) {
      node.nodeValue = saved.source;
      saved.lastApplied = null;
    }
    return;
  }
  if (!node || shouldSkip(node)) return;
  const current = String(node.nodeValue || "");
  if (!current.trim()) return;

  let record = originals.get(node);
  if (!record || typeof record === "string") {
    record = { source: typeof record === "string" ? record : current, lastApplied: null };
    originals.set(node, record);
  }

  if (record.lastApplied !== null && current !== record.lastApplied) {
    record.source = current;
  }

  const rawSource = String(record.source || current);
  const leading = rawSource.match(/^\s*/)?.[0] || "";
  const trailing = rawSource.match(/\s*$/)?.[0] || "";
  const core = rawSource.trim();
  const translated = dynamicTranslation(core, language);
  const next = `${leading}${translated}${trailing}`;
  record.lastApplied = next;
  if (node.nodeValue !== next) node.nodeValue = next;
}

function translateElementAttributes(element, language, attributeOriginals) {
  // V88_REACT_DYNAMIC_ATTRIBUTE_SOURCE
  // V90_RESTORE_ATTRIBUTES — same as V90_RESTORE_TEXT for placeholder/title/aria-label
  if (element && CURRENT_WEB_LANGUAGE !== "hinglish" && isInManagedRoot(element)) {
    const store = attributeOriginals.get(element);
    if (store) {
      for (const attr of ATTRIBUTES) {
        const saved = store[attr];
        if (saved && typeof saved === "object" && saved.lastApplied !== null && element.getAttribute?.(attr) === saved.lastApplied) {
          element.setAttribute(attr, saved.source);
          saved.lastApplied = null;
        }
      }
    }
    return;
  }
  if (!element || shouldSkip(element)) return;
  for (const attr of ATTRIBUTES) {
    if (!element.hasAttribute?.(attr)) continue;
    let store = attributeOriginals.get(element);
    if (!store) { store = {}; attributeOriginals.set(element, store); }
    const current = element.getAttribute(attr) || "";
    let record = store[attr];
    if (!record || typeof record === "string") {
      record = { source: typeof record === "string" ? record : current, lastApplied: null };
      store[attr] = record;
    }
    if (record.lastApplied !== null && current !== record.lastApplied) record.source = current;
    const translated = dynamicTranslation(record.source, language);
    record.lastApplied = translated;
    if (current !== translated) element.setAttribute(attr, translated);
  }
}

function translateTree(root, language, originals, attributeOriginals) {
  if (!root || shouldSkip(root)) return;

  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root, language, originals);
    return;
  }

  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;

  if (root.nodeType === Node.ELEMENT_NODE) {
    translateElementAttributes(root, language, attributeOriginals);
  }

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );

  let current = walker.currentNode;
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      translateTextNode(current, language, originals);
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      translateElementAttributes(current, language, attributeOriginals);
    }
    current = walker.nextNode();
  }
}

function isDedicatedLanguageScreen() {
  const path = String(window.location.pathname || "/").toLowerCase().replace(/\/+$/, "") || "/";
  const publicPaths = new Set([
    "/privacy",
    "/terms",
    "/refund-cancellation",
    "/safety",
    "/accessibility",
    "/help",
    "/contact",
    "/business"
  ]);
  return publicPaths.has(path);
}

export function useAppLanguage() {
  const value = useContext(AppLanguageContext);
  if (!value) {
    throw new Error("useAppLanguage must be used inside AppLanguageProvider");
  }
  return value;
}

export default function AppLanguageProvider({ children }) {
  const [language, setLanguageState] = useState(getStoredLanguage);
  const originalsRef = useRef(new WeakMap());
  const attributeOriginalsRef = useRef(new WeakMap());

  const setLanguage = useCallback((nextLanguage) => {
    // V90_SET_LANGUAGE — en / hi / hinglish
    const next = cleanWebLanguage(nextLanguage);
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.lang = next;
    setLanguageState(next);
    window.dispatchEvent(new CustomEvent(LANGUAGE_EVENT, { detail: { language: next } }));
  }, []);

  const toggleLanguage = useCallback(() => {
    // V90_TOGGLE_CYCLE — English -> हिन्दी -> Hinglish -> English
    setLanguage(language === "en" ? "hi" : language === "hi" ? "hinglish" : "en");
  }, [language, setLanguage]);

  useEffect(() => {
    const sync = (event) => {
      const next = event?.detail?.language || getStoredLanguage();
      // V90_SYNC_LANGUAGE — en / hi / hinglish
      const clean = cleanWebLanguage(next);
      setLanguageState(clean);
      document.documentElement.lang = clean;
    };
    const storage = (event) => {
      if (event.key === STORAGE_KEY) sync();
    };

    window.addEventListener(LANGUAGE_EVENT, sync);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(LANGUAGE_EVENT, sync);
      window.removeEventListener("storage", storage);
    };
  }, []);

  useEffect(() => {
    // V90_CURRENT_LANGUAGE
    CURRENT_WEB_LANGUAGE = language;
    document.documentElement.lang = htmlLangFor(language);
    const originals = originalsRef.current;
    const attributeOriginals = attributeOriginalsRef.current;
    let scheduled = false;

    const apply = (root = document.body) => {
      if (!root) return;
      translateTree(root, language, originals, attributeOriginals);
    };

    const scheduleApply = (root) => {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        apply(root || document.body);
      });
    };

    apply(document.body);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData") {
          scheduleApply(mutation.target);
          return;
        }
        if (mutation.addedNodes?.length) {
          scheduleApply(mutation.target);
          return;
        }
        if (mutation.type === "attributes") {
          scheduleApply(mutation.target);
          return;
        }
      }
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRIBUTES
      });
    }

    return () => observer.disconnect();
  }, [language]);

  const contextValue = useMemo(
    () => ({ language, setLanguage, toggleLanguage }),
    [language, setLanguage, toggleLanguage]
  );

  return (
    <AppLanguageContext.Provider value={contextValue}>
      {children}
      {/* V90_FLOATING_HIDDEN — replaced by the bottom picker (code kept) */}
      {SHOW_FLOATING_LANGUAGE_TOGGLE && !isDedicatedLanguageScreen() && (
        <button
          type="button"
          className="appLanguageToggle"
          onClick={toggleLanguage}
          aria-label={language === "hi" ? "Switch to English" : "हिन्दी में बदलें"}
          title={language === "hi" ? "Switch to English" : "हिन्दी में बदलें"}
        >
          <span aria-hidden="true">🌐</span>
          <strong>{language === "hi" ? "English" : "हिन्दी"}</strong>
        </button>
      )}
      {/* V90_BOTTOM_PICKER — very bottom of the page, like the app before login.
          Hidden on customer/driver dashboards (they have it in Profile / Hub). */}
      <WebLanguagePicker variant="bar" language={language} setLanguage={setLanguage} />
    </AppLanguageContext.Provider>
  );
}

/*
| V116 ADD-ONLY: browser popups (alert / confirm / prompt) follow the chosen
| website language too — the DOM translator cannot reach them.
*/
if (typeof window !== "undefined" && !window.__hrgV116Popups) {
  window.__hrgV116Popups = true;
  const v116Language = () => {
    const lang = String(document.documentElement.getAttribute("lang") || "en").toLowerCase();
    return lang === "hi" ? "hi" : lang === "hi-latn" ? "hinglish" : "en";
  };
  const v116Text = (message) => {
    if (typeof message !== "string" || !message) return message;
    try {
      const language = v116Language();
      return message
        .split("\n")
        .map((line) => (line.trim() ? dynamicTranslation(line, language) : line))
        .join("\n");
    } catch {
      return message;
    }
  };
  const v116Alert = window.alert.bind(window);
  const v116Confirm = window.confirm.bind(window);
  const v116Prompt = window.prompt.bind(window);
  window.alert = (message) => v116Alert(v116Text(message));
  window.confirm = (message) => v116Confirm(v116Text(message));
  window.prompt = (message, defaultValue) => v116Prompt(v116Text(message), defaultValue);
}
