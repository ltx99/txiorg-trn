/*
  Site settings for the Texas Rainbow News (TRN) subscription site.
  This is the only file you should need to edit. See README.md for where each value comes from.
*/
window.TRN_CONFIG = {
  orgName: "Texas IORG",
  orgFullName: "Grand Assembly of Texas, International Order of the Rainbow for Girls",
  mainSite: "https://www.txiorg.org/",
  newsletterName: "Texas Rainbow News",

  // "Email changes and questions" contact, shown on every page.
  contactEmail: "jsfaith1@aol.com",
  contactName: "Ms. Suzzette Faith",
  contactSubject: "TRN Update or Question",

  issuesPerYear: 4,

  // Deadlines shown on the page (display only).
  deadlines: [
    { who: "Board members", when: "November 1", note: "after submitting your Advisory Board paperwork" },
    { who: "Rainbow Girls, Pledge Girls and supporters", when: "December 1", note: "assemblies may send their subscriptions together after November 1" }
  ],

  // The Google Apps Script web app URL (ends in /exec).
  // Leave empty to run in demo mode: nothing is saved and payment is simulated.
  endpoint: "",

  // Price per subscriber. The backend charges its own PRICE script property, so change both together.
  price: 8,

  // Subscriptions run through December 31 of the year they're paid, whatever month someone joins.
  // New subscribers who pay on or after this date (MM-DD) are covered through the end of NEXT year
  // instead. Keep in step with NEXT_YEAR_FROM in Apps Script.
  nextYearFrom: "09-01",

  // Most subscribers on one sign-up (a Board Chairman doing a whole board, for example).
  maxSubscribers: 40,

  // Zeffy: the link to the "TRN subscription payment" form. Online payment stays hidden until this is set.
  zeffyUrl: "",
  // Suggested Zeffy tip, as a percent of the total, shown with the payment steps.
  zeffyTipPercent: 5,
  currency: "USD",

  // Roles. Every subscriber gives an assembly; "assemblyOptional" would let it be left blank.
  // The ids must match TYPES near the top of apps-script/Code.gs.
  subscriberTypes: [
    { id: "board", label: "Board Member" },
    { id: "girl", label: "Rainbow Girl", minor: true },
    { id: "pledge", label: "Pledge Girl", minor: true },
    { id: "supporter", label: "Adult Supporter" }
  ],

  // Assembly dropdown, grouped by area. "Other" is added automatically.
  assemblies: {
    "Dallas": ["Dallas #33", "Henderson Co. #369", "Kilgore #168", "North Texas #383", "Plano #320",
      "Richardson #291", "Roy Stanley #127", "Sunshine #375"],
    "Fort Worth": ["Alvarado #68", "Arlington #96", "Brazos River LT #385", "Burleson #374", "Fort Worth #15",
      "Heart of Texas #386", "Rose #382"],
    "Houston": ["Conroe #73", "Houston #8", "Melrose #167", "Mid County #159", "Pearland #337",
      "Trinity River #379", "West Side #233"],
    "San Antonio": ["Austin #5", "Liberty-Waco #18", "New Braunfels #277", "San Antonio #3", "Schertz #280"],
    "West Texas": ["Abilene #86", "Amarillo-Palo Duro", "El Paso #4", "Horizon #384"]
  },

  // Shown when someone chooses to pay by check.
  check: {
    payableTo: "Grand Assembly of Texas",
    note: "Write your confirmation number on the memo line."
  }
};
