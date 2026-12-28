import axios from "axios";

/*
|--------------------------------------------------------------------------
| Request Cancellation Helper
|--------------------------------------------------------------------------
|
| Axios AbortController cancellation browser me AbortError ki jagah
| CanceledError / ERR_CANCELED bhi de sakta hai. Ye normal control-flow hai,
| backend/network failure nahi. Is helper ko location/route searches me bhi
| reuse kiya ja sakta hai taaki console me false red errors na aayein.
|
*/

function isRequestCanceled(error) {
  return Boolean(
    axios.isCancel(error) ||
      error?.code ===
        "ERR_CANCELED" ||
      error?.name ===
        "CanceledError" ||
      error?.name ===
        "AbortError" ||
      error?.message ===
        "canceled"
  );
}

/*
|--------------------------------------------------------------------------
| API Base URL
|--------------------------------------------------------------------------
|
| DEVELOPMENT:
|
| Laptop:
| Frontend = http://localhost:5173
| Backend  = http://localhost:5001
|
| Mobile:
| Frontend = http://192.168.x.x:5173
| Backend  = http://192.168.x.x:5001
|
| Browser jis hostname se frontend kholta hai,
| development me wahi hostname backend ke liye use hoga.
|
| Isse:
| - localhost / local IP mismatch nahi hoga
| - refresh cookie properly kaam karegi
| - laptop aur mobile dono par same code chalega
|
| PRODUCTION:
|
| VITE_API_URL use hoga.
|
*/

const host =
  window.location.hostname ||
  "localhost";

const localApiUrl =
  `http://${host}:5001/api/v2`;

const configuredApiUrl =
  String(
    import.meta.env.VITE_API_URL ||
      ""
  )
    .trim()
    .replace(/\/+$/, "");

/*
|--------------------------------------------------------------------------
| Final API URL
|--------------------------------------------------------------------------
|
| Development me .env ka fixed local IP force nahi karna.
|
| Example:
|
| localhost:5173
|     ↓
| localhost:5001
|
| 10.138.247.5:5173
|     ↓
| 10.138.247.5:5001
|
*/

const apiBaseUrl =
  import.meta.env.PROD &&
  configuredApiUrl
    ? configuredApiUrl
    : localApiUrl;

/*
|--------------------------------------------------------------------------
| Debug
|--------------------------------------------------------------------------
*/

if (import.meta.env.DEV) {
  console.log(
    "HimRideG API:",
    apiBaseUrl
  );
}

/*
|--------------------------------------------------------------------------
| Axios Instance
|--------------------------------------------------------------------------
*/

const api = axios.create({
  baseURL: apiBaseUrl,

  timeout: 30000,

  headers: {
    "Content-Type":
      "application/json",

    Accept:
      "application/json"
  },

  /*
  |--------------------------------------------------------------------------
  | IMPORTANT
  |--------------------------------------------------------------------------
  |
  | Refresh-token httpOnly cookie bhejne ke liye required hai.
  |
  */

  withCredentials: true
});

/*
|--------------------------------------------------------------------------
| Saved Access Token
|--------------------------------------------------------------------------
*/

function getSavedToken() {
  return (
    sessionStorage.getItem(
      "himrideg_token"
    ) ||
    sessionStorage.getItem(
      "accessToken"
    ) ||
    sessionStorage.getItem(
      "token"
    ) ||
    ""
  );
}

/*
|--------------------------------------------------------------------------
| Session Identity Integrity — ADD-ONLY
|--------------------------------------------------------------------------
| UI user snapshot aur access-token identity ko compare karte hain. Agar ek
| browser tab me customer/driver session accidentally cross ho jaye to wrong
| role APIs ko 403 spam karne ke bajay session safely re-login par jayegi.
|--------------------------------------------------------------------------
*/

function getSavedUser() {
  try {
    return JSON.parse(
      sessionStorage.getItem(
        "himrideg_user"
      ) || "null"
    );
  } catch {
    return null;
  }
}

function decodeJwtPayload(
  token
) {
  try {
    const cleanToken =
      String(token || "")
        .replace(
          /^Bearer\s+/i,
          ""
        )
        .trim();

    const payloadPart =
      cleanToken.split(".")[1];

    if (!payloadPart) {
      return null;
    }

    const normalized =
      payloadPart
        .replace(/-/g, "+")
        .replace(/_/g, "/");

    const padded =
      normalized.padEnd(
        Math.ceil(
          normalized.length / 4
        ) * 4,
        "="
      );

    return JSON.parse(
      decodeURIComponent(
        Array.prototype.map.call(
          atob(padded),
          (character) =>
            "%" +
            (
              "00" +
              character
                .charCodeAt(0)
                .toString(16)
            ).slice(-2)
        ).join("")
      )
    );
  } catch {
    return null;
  }
}

function sessionIdentityMatches(
  token
) {
  const savedUser =
    getSavedUser();

  const payload =
    decodeJwtPayload(
      token
    );

  if (
    !savedUser ||
    !payload
  ) {
    return true;
  }

  const userRole =
    String(
      savedUser.role ||
        ""
    )
      .trim()
      .toLowerCase();

  const tokenRole =
    String(
      payload.role ||
        ""
    )
      .trim()
      .toLowerCase();

  const userId =
    String(
      savedUser._id ||
        savedUser.id ||
        ""
    ).trim();

  const tokenId =
    String(
      payload.sub ||
        payload.userId ||
        payload.id ||
        ""
    ).trim();

  const roleMatches =
    !userRole ||
    !tokenRole ||
    userRole === tokenRole;

  const idMatches =
    !userId ||
    !tokenId ||
    userId === tokenId;

  return (
    roleMatches &&
    idMatches
  );
}

function getExpectedSessionRole() {
  return String(
    getSavedUser()?.role ||
      ""
  )
    .trim()
    .toLowerCase();
}

/*
|--------------------------------------------------------------------------
| Save Access Token
|--------------------------------------------------------------------------
*/

function saveAccessToken(
  token
) {
  const cleanToken =
    String(token || "")
      .replace(
        /^Bearer\s+/i,
        ""
      )
      .trim();

  if (!cleanToken) {
    return;
  }

  sessionStorage.setItem(
    "himrideg_token",
    cleanToken
  );

  /*
  |--------------------------------------------------------------------------
  | Old Duplicate Keys Remove
  |--------------------------------------------------------------------------
  |
  | Ek hi canonical token rakhenge.
  |
  */

  sessionStorage.removeItem(
    "accessToken"
  );

  sessionStorage.removeItem(
    "token"
  );
}

/*
|--------------------------------------------------------------------------
| Clear Login Data
|--------------------------------------------------------------------------
*/

function clearLoginData() {
  const authKeys = [
    "himrideg_token",
    "himrideg_user",
    "himrideg_role",
    "accessToken",
    "token",
    "authToken",
    "himridegToken"
  ];

  authKeys.forEach((key) => {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  });

  // Very old builds stored auth payloads under these generic keys.
  // Current project does not use them as canonical state, so stale copies
  // must not survive logout and interfere with legacy dashboard helpers.
  localStorage.removeItem("auth");
  localStorage.removeItem("user");
}

/*
|--------------------------------------------------------------------------
| Request Interceptor
|--------------------------------------------------------------------------
|
| Har API request se pehle fresh token sessionStorage se uthta hai.
|
*/

api.interceptors.request.use(
  (config) => {
    const cleanToken =
      String(
        getSavedToken()
      )
        .replace(
          /^Bearer\s+/i,
          ""
        )
        .trim();

    config.headers =
      config.headers || {};

    if (cleanToken) {
      /*
      |--------------------------------------------------------------------------
      | Token/User Role Guard
      |--------------------------------------------------------------------------
      */

      if (
        !sessionIdentityMatches(
          cleanToken
        )
      ) {
        clearLoginData();

        dispatchUnauthorized(
          "token_user_identity_mismatch"
        );

        return Promise.reject(
          new axios.CanceledError(
            "HimRideG session identity mismatch"
          )
        );
      }

      config.headers.Authorization =
        `Bearer ${cleanToken}`;
    } else {
      delete config.headers
        .Authorization;
    }

    const expectedRole =
      getExpectedSessionRole();

    if (expectedRole) {
      config.headers[
        "X-HimRideG-Role"
      ] = expectedRole;
    }

    /*
    |--------------------------------------------------------------------------
    | Credentials
    |--------------------------------------------------------------------------
    |
    | Har request par refresh cookie allow karo.
    |
    */

    config.withCredentials =
      true;

    return config;
  },

  (error) => {
    return Promise.reject(
      error
    );
  }
);

/*
|--------------------------------------------------------------------------
| Refresh State
|--------------------------------------------------------------------------
|
| Agar ek hi time par 5 requests ko 401 mile,
| refresh API sirf ek baar chalegi.
|
*/

let isRefreshing = false;

let refreshWaitQueue = [];

/*
|--------------------------------------------------------------------------
| Auth Failure Classification
|--------------------------------------------------------------------------
|
| Payment button par temporary refresh/network/CORS failure ki wajah se
| customer ko turant global logout nahi karna chahiye. Backend phir bhi
| protected rahega; payment request unauthorized hi fail hogi.
|
*/

function isPaymentApiRequest(requestUrl) {
  return String(requestUrl || "").includes("/payments/");
}

function isHardRefreshFailure(refreshError) {
  const refreshStatus =
    refreshError?.response?.status;

  return (
    refreshStatus === 401 ||
    refreshStatus === 403
  );
}

function dispatchUnauthorized(reason = "session_expired", role = getExpectedSessionRole()) {
  window.dispatchEvent(
    new CustomEvent("himrideg:unauthorized", {
      detail: { reason, role }
    })
  );
}

/*
|--------------------------------------------------------------------------
| Resolve Refresh Queue
|--------------------------------------------------------------------------
*/

function onRefreshDone(
  newToken
) {
  refreshWaitQueue.forEach(
    ({
      resolve,
      reject,
      originalError
    }) => {
      if (newToken) {
        resolve(newToken);
      } else {
        reject(
          originalError ||
            new Error(
              "Session refresh failed"
            )
        );
      }
    }
  );

  refreshWaitQueue = [];
}

/*
|--------------------------------------------------------------------------
| Refresh Session
|--------------------------------------------------------------------------
|
| Ye normal "api" instance use nahi karta,
| warna response interceptor ka infinite loop ban sakta hai.
|
*/

async function refreshSession() {
  const refreshUrl =
    `${apiBaseUrl}/auth/refresh`;

  const response =
    await axios.post(
      refreshUrl,

      {},

      {
        withCredentials:
          true,

        timeout: 30000,

        headers: {
          "Content-Type":
            "application/json",

          Accept:
            "application/json",

          /*
          | Role-isolated refresh cookie selection on backend
          */
          "X-HimRideG-Role":
            getExpectedSessionRole()
        }
      }
    );

  /*
  |--------------------------------------------------------------------------
  | Find New Access Token
  |--------------------------------------------------------------------------
  */

  const newToken =
    response.data
      ?.data
      ?.accessToken ||
    response.data
      ?.data
      ?.token ||
    response.data
      ?.accessToken ||
    response.data
      ?.token ||
    "";

  if (!newToken) {
    throw new Error(
      "Refresh response me access token nahi mila"
    );
  }

  /*
  |--------------------------------------------------------------------------
  | Save New Token
  |--------------------------------------------------------------------------
  */

  saveAccessToken(
    newToken
  );

  /*
  |--------------------------------------------------------------------------
  | Update User
  |--------------------------------------------------------------------------
  */

  const refreshedUser =
    response.data
      ?.data
      ?.user;

  if (refreshedUser) {
    sessionStorage.setItem(
      "himrideg_user",
      JSON.stringify(
        refreshedUser
      )
    );

    if (
      refreshedUser.role
    ) {
      sessionStorage.setItem(
        "himrideg_role",
        refreshedUser.role
      );
    }
  }

  return String(
    newToken
  )
    .replace(
      /^Bearer\s+/i,
      ""
    )
    .trim();
}

/*
|--------------------------------------------------------------------------
| Response Interceptor
|--------------------------------------------------------------------------
*/

api.interceptors.response.use(
  /*
  |--------------------------------------------------------------------------
  | Success
  |--------------------------------------------------------------------------
  */

  (response) => {
    return response;
  },

  /*
  |--------------------------------------------------------------------------
  | Error
  |--------------------------------------------------------------------------
  */

  async (error) => {
    /*
    |--------------------------------------------------------------------------
    | Intentionally Canceled Request
    |--------------------------------------------------------------------------
    |
    | Autocomplete/route requests ko AbortController se cancel karna expected
    | behavior hai. Canceled request ko backend network error mat banao.
    |
    */

    if (isRequestCanceled(error)) {
      return Promise.reject(
        error
      );
    }

    /*
    |--------------------------------------------------------------------------
    | Network Error
    |--------------------------------------------------------------------------
    */

    if (!error.response) {
      console.error(
        "Backend network error"
      );

      console.error(
        "API URL:",
        apiBaseUrl
      );

      console.error(
        "Reason:",
        error.message
      );

      return Promise.reject(
        error
      );
    }

    const status =
      error.response.status;

    const originalRequest =
      error.config || {};

    const requestUrl =
      String(
        originalRequest.url ||
          ""
      );

    /*
    |--------------------------------------------------------------------------
    | Authentication Requests
    |--------------------------------------------------------------------------
    |
    | In endpoints ko khud refresh nahi karna chahiye.
    |
    */

    const cleanRequestPath =
      requestUrl
        .split("?")[0]
        .split("#")[0]
        .replace(/\/+$/, "");

    const isGoogleLoginRequest =
      cleanRequestPath === "/auth/google" ||
      cleanRequestPath.endsWith(
        "/api/v2/auth/google"
      );

    const isAuthRequest =
      requestUrl.includes(
        "/login"
      ) ||
      requestUrl.includes(
        "/send-otp"
      ) ||
      requestUrl.includes(
        "/verify-otp"
      ) ||
      requestUrl.includes(
        "/refresh"
      ) ||
      requestUrl.includes(
        "/auth/logout"
      ) ||
      isGoogleLoginRequest;

    /*
    |--------------------------------------------------------------------------
    | Access Token Expired
    |--------------------------------------------------------------------------
    |
    | Protected API ne 401 diya:
    |
    | 1. refresh token cookie se new access token lo
    | 2. old request retry karo
    |
    */

    // Admin sessions use the existing admin bearer; never rotate through a rider cookie.
    if (status === 401 && !isAuthRequest && getExpectedSessionRole() === "admin") {
      const requestIsMe = cleanRequestPath === "/admin/me" || cleanRequestPath.endsWith("/api/v2/admin/me");
      let invalid = !getSavedToken() || requestIsMe;
      if (!invalid) {
        try {
          await axios.get(`${apiBaseUrl}/admin/me`, { headers: { Authorization: `Bearer ${getSavedToken()}` }, withCredentials: false, timeout: 8000 });
        } catch (verifyError) {
          invalid = [401, 403].includes(verifyError?.response?.status);
        }
      }
      if (invalid && getExpectedSessionRole() === "admin") {
        clearLoginData();
        dispatchUnauthorized("admin_session_invalid", "admin");
      }
      return Promise.reject(error);
    }

    if (
      status === 401 &&
      !isAuthRequest &&
      !originalRequest._retried
    ) {
      originalRequest._retried =
        true;

      /*
      |--------------------------------------------------------------------------
      | Refresh Already Running
      |--------------------------------------------------------------------------
      */

      if (isRefreshing) {
        try {
          const newToken =
            await new Promise(
              (
                resolve,
                reject
              ) => {
                refreshWaitQueue.push(
                  {
                    resolve,
                    reject,
                    originalError:
                      error
                  }
                );
              }
            );

          originalRequest.headers =
            originalRequest.headers ||
            {};

          originalRequest
            .headers
            .Authorization =
            `Bearer ${newToken}`;

          originalRequest
            .withCredentials =
            true;

          return api(
            originalRequest
          );
        } catch (
          queueError
        ) {
          return Promise.reject(
            queueError
          );
        }
      }

      /*
      |--------------------------------------------------------------------------
      | Start Refresh
      |--------------------------------------------------------------------------
      */

      isRefreshing = true;

      try {
        const newToken =
          await refreshSession();

        /*
        |--------------------------------------------------------------------------
        | Mark Refresh Complete
        |--------------------------------------------------------------------------
        */

        isRefreshing =
          false;

        /*
        |--------------------------------------------------------------------------
        | Release Waiting Requests
        |--------------------------------------------------------------------------
        */

        onRefreshDone(
          newToken
        );

        /*
        |--------------------------------------------------------------------------
        | Retry Failed Request
        |--------------------------------------------------------------------------
        */

        originalRequest.headers =
          originalRequest.headers ||
          {};

        originalRequest
          .headers
          .Authorization =
          `Bearer ${newToken}`;

        originalRequest
          .withCredentials =
          true;

        return api(
          originalRequest
        );
      } catch (
        refreshError
      ) {
        /*
        |--------------------------------------------------------------------------
        | Refresh Failed
        |--------------------------------------------------------------------------
        */

        isRefreshing =
          false;

        onRefreshDone(
          null
        );

        console.warn(
          "Session refresh fail hui - login page par bhej rahe hain.",
          refreshError
            ?.response
            ?.data
            ?.message ||
            refreshError
              ?.message ||
            ""
        );

        /*
        |--------------------------------------------------------------------------
        | Hard Session Failure vs Temporary Failure
        |--------------------------------------------------------------------------
        |
        | 401/403 from /auth/refresh = session really invalid/expired.
        | Network / timeout / CORS / 5xx = temporary backend problem; login data
        | ko delete nahi karna.
        |
        | IMPORTANT PAYMENT RULE:
        | Online Payment click par refresh fail hone se customer ko dashboard se
        | force-logout nahi karenge. Payment backend request unauthorized hi rahegi
        | aur modal error show karega, but customer ka dashboard state preserve hoga.
        |
        */

        const hardSessionFailure =
          isHardRefreshFailure(
            refreshError
          );

        const paymentRequest =
          isPaymentApiRequest(
            requestUrl
          );

        if (
          hardSessionFailure &&
          !paymentRequest
        ) {
          const expiredRole = getExpectedSessionRole();
          clearLoginData();

          dispatchUnauthorized(
            "refresh_session_invalid", expiredRole
          );
        } else if (paymentRequest) {
          console.warn(
            "Payment request auth refresh fail hui; false auto-logout suppress kiya gaya."
          );

          window.dispatchEvent(
            new CustomEvent(
              "himrideg:payment-auth-error",
              {
                detail: {
                  status:
                    refreshError
                      ?.response
                      ?.status ||
                    0,
                  message:
                    refreshError
                      ?.response
                      ?.data
                      ?.message ||
                    refreshError
                      ?.message ||
                    "Payment session refresh failed"
                }
              }
            )
          );
        }

        return Promise.reject(
          refreshError
        );
      }
    }

    /*
    |--------------------------------------------------------------------------
    | Role / Account Mismatch 403 Safety — ADD-ONLY
    |--------------------------------------------------------------------------
    | Driver profile ka 403 while UI thinks user is driver strongly indicates
    | stale/mixed browser identity. Approval-related feed 403 ko logout nahi
    | karte; sirf explicit role/account mismatch messages par session reset.
    */

    if (
      status === 403 &&
      !isAuthRequest
    ) {
      const backendMessage =
        String(
          error.response?.data?.message ||
            ""
        )
          .trim()
          .toLowerCase();

      const explicitRoleMismatch =
        backendMessage.includes(
          "only drivers can access this route"
        ) ||
        backendMessage.includes(
          "this account is not a driver account"
        ) ||
        backendMessage.includes(
          "only drivers can access driver active rides"
        ) ||
        backendMessage.includes(
          "session role mismatch"
        );

      if (explicitRoleMismatch) {
        const expiredRole = getExpectedSessionRole();
        clearLoginData();

        dispatchUnauthorized(
          "protected_role_mismatch", expiredRole
        );
      }
    }

    /*
    |--------------------------------------------------------------------------
    | Other Unauthorized Response
    |--------------------------------------------------------------------------
    */

    if (
      status === 401 &&
      !isAuthRequest
    ) {
      const paymentRequest =
        isPaymentApiRequest(
          requestUrl
        );

      /*
      |--------------------------------------------------------------------------
      | Never False-Logout From Payment Button
      |--------------------------------------------------------------------------
      |
      | Payment endpoint ki 401 ko global logout signal me convert nahi karna.
      | Payment modal error handle karega. Backend authorization bypass nahi hota.
      |
      */

      if (!paymentRequest) {
        const expiredRole = getExpectedSessionRole();
        clearLoginData();

        dispatchUnauthorized(
          "protected_request_unauthorized", expiredRole
        );
      }
    }

    return Promise.reject(
      error
    );
  }
);

/*
|--------------------------------------------------------------------------
| Exports
|--------------------------------------------------------------------------
*/

export {
  apiBaseUrl,
  clearLoginData,
  getSavedToken,
  isRequestCanceled,
  saveAccessToken
};

export default api;