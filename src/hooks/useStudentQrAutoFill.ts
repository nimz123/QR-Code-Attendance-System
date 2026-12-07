import { useState } from 'react';
import {
  buildStudentTimeOutAutoFill,
  parseTeacherQrPayload,
  StudentTimeOutAutoFillData,
  TeacherQrPayload
} from '../components/TeacherQrAttendance';

export interface UseStudentQrAutoFillOptions {
  onTimeOutAutoFill?: (data: StudentTimeOutAutoFillData) => Promise<void> | void;
  onTimeInScanned?: (payload: TeacherQrPayload) => Promise<void> | void;
}

export function useStudentQrAutoFill(options?: UseStudentQrAutoFillOptions) {
  const [timeOutForm, setTimeOutForm] = useState<StudentTimeOutAutoFillData | null>(null);
  const [lastScannedQr, setLastScannedQr] = useState<TeacherQrPayload | null>(null);
  const [scanError, setScanError] = useState<string>('');
  const [isProcessingQr, setIsProcessingQr] = useState<boolean>(false);

  const handleQrScanned = async (rawQrText: string) => {
    setScanError('');
    setIsProcessingQr(true);

    try {
      const parsed = parseTeacherQrPayload(rawQrText);
      if (!parsed) {
        setScanError('Invalid or unrecognized teacher QR code.');
        return null;
      }

      setLastScannedQr(parsed);

      if (parsed.mode === 'TIME_OUT') {
        const autoFilled = buildStudentTimeOutAutoFill(rawQrText);
        if (!autoFilled) {
          setScanError('Unable to auto-fill Time-Out details from QR code.');
          return null;
        }

        setTimeOutForm(autoFilled);

        if (options?.onTimeOutAutoFill) {
          await options.onTimeOutAutoFill(autoFilled);
        }

        return autoFilled;
      }

      if (options?.onTimeInScanned) {
        await options.onTimeInScanned(parsed);
      }

      return parsed;
    } catch (err) {
      console.error('QR scan auto-fill error:', err);
      setScanError('Failed to process scanned QR code.');
      return null;
    } finally {
      setIsProcessingQr(false);
    }
  };

  const clearTimeOutForm = () => {
    setTimeOutForm(null);
    setScanError('');
  };

  return {
    timeOutForm,
    setTimeOutForm,
    lastScannedQr,
    scanError,
    isProcessingQr,
    handleQrScanned,
    clearTimeOutForm
  };
}

export default useStudentQrAutoFill;