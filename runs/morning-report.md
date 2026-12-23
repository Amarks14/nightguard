# 🛡️ NightGuard Morning Report

**Shift ID:** `shift-2026-12-23T10-38-30-262Z`  
**Execution Window:** 2026-12-23T10:38:30.262Z ➔ 2026-12-23T16:37:22.604Z (358.9 min total)  
**Total Passes:** 24  
**Git Commit SHA:** `d774b3a264ffbbeb28f6ca171ec35454018064c5`  
**SonarQube Cloud Quality Gate:** **OK**  

---

## 🔄 Crash-Recovery & Resumes
_None (uninterrupted run)._

---

## 🔍 Discovered Security & Resilience Findings
1. **[HIGH]** `main.py:25` - Missing Password Hashing (fastapi-audit)
2. **[HIGH]** `test_security.py:24` - Hardcoded Password Literal (fastapi-audit)
3. **[HIGH]** `test_security.py:48` - Hardcoded Password Literal (fastapi-audit)
4. **[HIGH]** `test_security.py:52` - Hardcoded Password Literal (fastapi-audit)
5. **[LOW]** `test_security.py:24` - hardcoded_password_string (bandit)
6. **[LOW]** `test_security.py:36` - assert_used (bandit)
7. **[LOW]** `test_security.py:37` - assert_used (bandit)
8. **[LOW]** `test_security.py:41` - assert_used (bandit)
9. **[LOW]** `test_security.py:42` - assert_used (bandit)
10. **[LOW]** `test_security.py:43` - assert_used (bandit)
11. **[LOW]** `test_security.py:48` - hardcoded_password_funcarg (bandit)
12. **[LOW]** `test_security.py:52` - hardcoded_password_funcarg (bandit)
13. **[LOW]** `test_security.py:56` - assert_used (bandit)
14. **[LOW]** `test_security.py:57` - assert_used (bandit)
15. **[LOW]** `test_security.py:58` - assert_used (bandit)
16. **[LOW]** `test_security.py:38` - assert_used (bandit)
17. **[LOW]** `test_security.py:39` - assert_used (bandit)
18. **[LOW]** `test_security.py:43` - assert_used (bandit)
19. **[LOW]** `test_security.py:44` - assert_used (bandit)
20. **[LOW]** `test_security.py:45` - assert_used (bandit)
21. **[LOW]** `test_security.py:63` - assert_used (bandit)
22. **[LOW]** `test_security.py:64` - assert_used (bandit)
23. **[LOW]** `test_security.py:65` - assert_used (bandit)

---

## 🛠️ Tirion Headless Patch Attempts
1. Branch: `nightguard/fix-fastapi-unhashed-pwd-25` | Finding: `fastapi-unhashed-pwd-25` | Worker Exit: `0`
2. Branch: `nightguard/fix-fastapi-hardcoded-pwd-24` | Finding: `fastapi-hardcoded-pwd-24` | Worker Exit: `0`
3. Branch: `nightguard/fix-bandit-B101-38` | Finding: `bandit-B101-38` | Worker Exit: `0`

---

## ⚖️ Gatekeeper Verdicts (Pytest + SonarQube)
1. **APPROVED** - Branch: `nightguard/fix-fastapi-unhashed-pwd-25` | Reason: APPROVED
2. **APPROVED** - Branch: `nightguard/fix-fastapi-hardcoded-pwd-24` | Reason: APPROVED
3. **APPROVED** - Branch: `nightguard/fix-bandit-B101-38` | Reason: APPROVED
4. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
5. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
6. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
7. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
8. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
9. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
10. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
11. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
12. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
13. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
14. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
15. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
16. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
17. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
18. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
19. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
20. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
21. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
22. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
23. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY
24. **REJECTED** - Branch: `none` | Reason: PATCH_FAILED_OR_EMPTY

---

## 🚨 What Went Wrong / Needs Human Attention
1. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
2. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
3. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
4. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
5. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
6. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
7. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
8. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
9. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
10. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
11. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
12. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
13. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
14. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
15. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
16. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
17. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
18. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
19. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
20. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
21. ⚠️ **Rejected Patch on none**: Verification failed: PATCH_FAILED_OR_EMPTY
