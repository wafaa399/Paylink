// Realistic demo data for the mock billers.
// Keys are upper-case account references so lookups are case-insensitive.
const electroCoAccounts = {
  "E-1001": {
    customerName: "Ahmed Hassan",
    address: "Nasr City, Cairo",
    amountDue: "350.00",
    billReference: "EC-2026-1001"
  },
  "E-1002": {
    customerName: "Mona Ali",
    address: "Dokki, Giza",
    amountDue: "125.75",
    billReference: "EC-2026-1002"
  },
  "E-1003": {
    customerName: "Karim Mahmoud",
    address: "Smouha, Alexandria",
    amountDue: "1500.00",
    billReference: "EC-2026-1003"
  }
};

const aquaCoAccounts = {
  "W-2001": {
    customerName: "Sara Ibrahim",
    address: "Maadi, Cairo",
    amountDue: "180.00",
    billReference: "AQ-2026-2001"
  },
  "W-2002": {
    customerName: "Omar Farouk",
    address: "Mansoura, Dakahlia",
    amountDue: "90.50",
    billReference: "AQ-2026-2002"
  },
  "W-2003": {
    customerName: "Nour Adel",
    address: "6th of October, Giza",
    amountDue: "420.25",
    billReference: "AQ-2026-2003"
  }
};

function findElectroCoAccount(accountReference) {
  return electroCoAccounts[String(accountReference || "").toUpperCase()] || null;
}

function findAquaCoAccount(accountReference) {
  return aquaCoAccounts[String(accountReference || "").toUpperCase()] || null;
}

module.exports = {
  electroCoAccounts,
  aquaCoAccounts,
  findElectroCoAccount,
  findAquaCoAccount
};
