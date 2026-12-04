import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { currentDevice, validateEmail, validatePassword } from '@/account/device';
import { registerAccount, type AuthResult, type AuthStage } from '@/account/flows.ts';
import { errorMessage, http } from '@/api/authClient';
import { AuthProgress } from '@/components/AuthProgress';
import { Button } from '@/components/Button';
import { Card, ErrorBanner, Field, KeyFingerprint, LockBadge } from '@/components/forms';
import { fingerprint } from '@/crypto/index.ts';
import { useSession } from '@/store/session';
import { colors, spacing, typography } from '@/theme';

type Errors = Partial<Record<'name' | 'email' | 'password' | 'confirm', string | null>>;

export default function RegisterScreen() {
  const signIn = useSession((s) => s.signIn);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ stage: AuthStage; fraction: number } | null>(null);
  const [result, setResult] = useState<AuthResult | null>(null);

  async function submit() {
    const next: Errors = {
      name: name.trim().length < 2 ? 'Introdu numele complet.' : null,
      email: validateEmail(email),
      password: validatePassword(password),
      confirm: password !== confirm ? 'Parolele nu coincid.' : null,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;

    setFailure(null);
    setProgress({ stage: 'keys', fraction: 0 });
    try {
      const device = await currentDevice();
      const res = await registerAccount(
        http,
        { name: name.trim(), email: email.trim().toLowerCase(), password, device },
        (stage, fraction = 0) => setProgress({ stage, fraction }),
      );
      setPassword('');
      setConfirm('');
      setResult(res);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setProgress(null);
    }
  }

  if (result) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Card>
          <LockBadge label="CHEI GENERATE PE TELEFON" />
          <Text style={styles.title}>Cheile tale sunt gata</Text>
          <Text style={styles.text}>
            P-256 pentru schimbul de chei, ML-KEM-768 (rezistent la calculatoare cuantice) și Ed25519 pentru
            semnături. Cheile private au rămas pe acest telefon.
          </Text>
          <View style={{ paddingVertical: spacing.lg }}>
            <KeyFingerprint value={fingerprint(result.identity)} large />
          </View>
          <Text style={styles.text}>
            Colegii pot compara această amprentă cu cea afișată la ei ca să fie siguri că vorbesc cu tine.
          </Text>
        </Card>
        <Button label="Continuă" onPress={() => void signIn(result.tokens, result.identity)} />
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {progress ? (
          <AuthProgress stage={progress.stage} fraction={progress.fraction} />
        ) : (
          <>
            <ErrorBanner message={failure} />
            <Field label="NUME" value={name} onChangeText={setName} autoComplete="name" error={errors.name} />
            <Field
              label="EMAIL"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              error={errors.email}
            />
            <Field
              label="PAROLĂ (MINIM 12 CARACTERE)"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              error={errors.password}
            />
            <Field
              label="CONFIRMĂ PAROLA"
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              error={errors.confirm}
            />
            <Text style={styles.hint}>
              Parola nu este trimisă serverului. Din ea se derivă pe telefon o cheie de autentificare și una care îți
              protejează cheile private.
            </Text>
            <Button label="Creează contul" onPress={() => void submit()} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg },
  title: { color: colors.text, fontSize: typography.title, fontWeight: '700' },
  text: { color: colors.textMuted, fontSize: typography.body, lineHeight: 20 },
  hint: { color: colors.textMuted, fontSize: typography.label, lineHeight: 16 },
});
