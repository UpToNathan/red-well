/* Red Well's certificates: ML-DSA-65 keys, each grown from a 32-byte seed. */
#include <openssl/base.h>
#include <openssl/asn1.h>
#include <openssl/bn.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/mem.h>
#include <openssl/nid.h>
#include <openssl/x509.h>
#include <openssl/x509v3.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define SEED_LEN 32u
#define MAX_NAME 128u

static int add_ext(X509 *cert, X509 *issuer, int nid, const char *value) {
    X509V3_CTX ctx;
    X509V3_set_ctx(&ctx, issuer, cert, NULL, NULL, 0);
    X509_EXTENSION *ext = X509V3_EXT_nconf_nid(NULL, &ctx, nid, value);
    int ok = ext != NULL && X509_add_ext(cert, ext, -1) == 1;
    X509_EXTENSION_free(ext);
    return ok;
}

/* Letters, digits, '.', '-' and ' ' only, so that a name cannot say more than a name. */
static int copy_name(char out[MAX_NAME + 1u], const uint8_t *name, size_t len) {
    if (name == NULL || len == 0u || len > MAX_NAME) return 0;
    for (size_t i = 0u; i < len; i++) {
        uint8_t b = name[i];
        if (!((b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') ||
              b == '.' || b == '-' || b == ' ')) return 0;
        out[i] = (char)b;
    }
    out[len] = '\0';
    return 1;
}

/* Without `ca_der`: the certificate of an authority called `name`, which signs itself. With it: a
 * server's certificate for the host `name`, signed by that authority's key. Returns 1 and the
 * length in `out_len`, or 0. */
int32_t redwell_make_cert(const uint8_t *name, size_t name_len,
                          const uint8_t *ca_der, size_t ca_len,
                          const uint8_t *ca_seed, size_t ca_seed_len,
                          const uint8_t *seed, size_t seed_len,
                          const uint8_t *serial, size_t serial_len,
                          int64_t from, int64_t until,
                          uint8_t *out, size_t out_cap, uint64_t *out_len) {
    char text[MAX_NAME + 1u];
    char san[MAX_NAME + 32u];
    if (!copy_name(text, name, name_len) || ca_seed_len != SEED_LEN || seed_len != SEED_LEN ||
        serial_len == 0u || serial_len > 20u || from > until || out == NULL || out_len == NULL) return 0;
    int is_ca = ca_len == 0u;
    int32_t ok = 0;
    X509 *ca = NULL;
    X509 *cert = X509_new();
    BIGNUM *num = BN_bin2bn(serial, serial_len, NULL);
    EVP_PKEY *key = EVP_PKEY_pqdsa_new_raw_private_key(NID_MLDSA65, seed, SEED_LEN);
    EVP_PKEY *signer = EVP_PKEY_pqdsa_new_raw_private_key(NID_MLDSA65, ca_seed, SEED_LEN);
    if (cert == NULL || num == NULL || key == NULL || signer == NULL) goto done;
    if (!is_ca) {
        const uint8_t *p = ca_der;
        ca = d2i_X509(NULL, &p, (long)ca_len);
        if (ca == NULL || p != ca_der + ca_len || X509_check_private_key(ca, signer) != 1) goto done;
    }
    X509 *issuer = is_ca ? cert : ca;
    if (X509_set_version(cert, X509_VERSION_3) != 1 ||
        BN_to_ASN1_INTEGER(num, X509_get_serialNumber(cert)) == NULL ||
        ASN1_TIME_set_posix(X509_getm_notBefore(cert), from) == NULL ||
        ASN1_TIME_set_posix(X509_getm_notAfter(cert), until) == NULL ||
        X509_set_pubkey(cert, key) != 1) goto done;
    if (is_ca) {
        if (X509_NAME_add_entry_by_txt(X509_get_subject_name(cert), "CN", MBSTRING_UTF8,
                                       (const uint8_t *)text, -1, -1, 0) != 1 ||
            X509_set_issuer_name(cert, X509_get_subject_name(cert)) != 1 ||
            !add_ext(cert, issuer, NID_basic_constraints, "critical,CA:TRUE,pathlen:0") ||
            !add_ext(cert, issuer, NID_key_usage, "critical,keyCertSign") ||
            !add_ext(cert, issuer, NID_subject_key_identifier, "hash")) goto done;
    } else {
        (void)snprintf(san, sizeof(san), "critical,DNS:%s", text);
        if (X509_set_issuer_name(cert, X509_get_subject_name(ca)) != 1 ||
            !add_ext(cert, issuer, NID_basic_constraints, "critical,CA:FALSE") ||
            !add_ext(cert, issuer, NID_key_usage, "critical,digitalSignature") ||
            !add_ext(cert, issuer, NID_ext_key_usage, "serverAuth") ||
            !add_ext(cert, issuer, NID_authority_key_identifier, "keyid:always") ||
            !add_ext(cert, issuer, NID_subject_alt_name, san)) goto done;
    }
    /* ML-DSA hashes for itself. */
    if (X509_sign(cert, signer, NULL) <= 0) goto done;
    int len = i2d_X509(cert, NULL);
    if (len <= 0 || (size_t)len > out_cap) goto done;
    uint8_t *at = out;
    if (i2d_X509(cert, &at) != len) goto done;
    *out_len = (uint64_t)len;
    ok = 1;
done:
    EVP_PKEY_free(signer);
    EVP_PKEY_free(key);
    BN_free(num);
    X509_free(cert);
    X509_free(ca);
    ERR_clear_error();
    return ok;
}
